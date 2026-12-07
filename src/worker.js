// Budget API — Cloudflare Worker + D1. Static files in /public are served by the assets binding.
import { emptyState, compute, dueAutoTx, parseBankText, guessCategory, canSeeItem, seedItems, catsInOrder,
         todayISO, ymOf, parseAmount, norm, upcomingAuto, KINDS, dh, ownerOf, scopeState, seedPersonal, TRIP_CATS } from '../public/core.js';
import SCHEMA from '../schema.sql';

const SESSION_DAYS = 60;
const ID_RE = /^[A-Za-z0-9_|:.\-]{1,80}$/;
const enc = new TextEncoder();

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const fail = (status, error) => json({ error }, status);
class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
const bad = (m, s = 400) => { throw new HttpError(s, m); };

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const randHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function pbkdf2(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g).map(h => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256));
}
const safeEq = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
const now = () => Date.now();

async function limit(env, key, max = 10, windowMs = 15 * 60 * 1000) {
  const row = await env.DB.prepare('SELECT n, reset FROM attempts WHERE key=?').bind(key).first();
  if (row && row.reset > now()) {
    if (row.n >= max) bad('Trop de tentatives. Réessayez dans quelques minutes.', 429);
    await env.DB.prepare('UPDATE attempts SET n=n+1 WHERE key=?').bind(key).run();
  } else await env.DB.prepare('INSERT OR REPLACE INTO attempts(key,n,reset) VALUES(?,1,?)').bind(key, now() + windowMs).run();
}

async function newSession(env, uid) {
  const token = randHex(32);
  await env.DB.prepare('INSERT INTO sessions(hash,uid,expires) VALUES(?,?,?)').bind(await sha256(token), uid, now() + SESSION_DAYS * 864e5).run();
  return `sid=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`;
}
async function currentUser(req, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)sid=([a-f0-9]{64})/);
  if (!m) return null;
  return env.DB.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.uid WHERE s.hash=? AND s.expires>?').bind(await sha256(m[1]), now()).first();
}
async function tokenUser(req, env, scope) {
  const m = (req.headers.get('authorization') || '').match(/^Bearer\s+(bt_[a-f0-9]{40})$/i)
         || [null, new URL(req.url).searchParams.get('token')];
  if (!m[1] || !/^bt_[a-f0-9]{40}$/.test(m[1])) bad('Jeton manquant', 401);
  const row = await env.DB.prepare('SELECT t.scope, t.hash, u.* FROM tokens t JOIN users u ON u.id=t.uid WHERE t.hash=?').bind(await sha256(m[1])).first();
  if (!row || (row.scope !== scope && row.scope !== 'all')) bad('Jeton invalide', 401);
  await env.DB.prepare('UPDATE tokens SET last_used=? WHERE hash=?').bind(now(), row.hash).run();
  return row;
}
const publicUser = u => ({ id: u.id, name: u.name, role: u.role, color: u.color, username: u.username });
const checkPassword = p => { if (typeof p !== 'string' || p.length < 8) bad('Mot de passe : 8 caractères minimum.'); };
const checkUsername = u => { if (typeof u !== 'string' || !/^[a-z0-9._-]{2,32}$/.test(u)) bad("Nom d'utilisateur : 2 à 32 caractères (lettres minuscules, chiffres, . _ -)."); };

/* ---------- schema: created on first use, so a fresh database needs no command line ---------- */
const SCHEMA_STATEMENTS = SCHEMA.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
  .split(';').map(x => x.trim()).filter(Boolean);
let schemaReady = null; // once per Worker instance; every statement is "IF NOT EXISTS"
function ensureSchema(env) {
  schemaReady ??= env.DB.batch(SCHEMA_STATEMENTS.map(q => env.DB.prepare(q))).catch(e => { schemaReady = null; throw e; });
  return schemaReady;
}

/* ---------- items ---------- */
async function loadState(env, hid) {
  const S = emptyState(), deleted = new Set();
  const { results } = await env.DB.prepare('SELECT kind,id,data,del FROM items WHERE hid=?').bind(hid).all();
  for (const r of results) { if (r.del) { deleted.add(`${r.kind}:${r.id}`); continue; } S[r.kind]?.set(r.id, JSON.parse(r.data)); }
  return { S, deleted };
}
function upsert(env, hid, uid, kind, id, data) {
  return env.DB.prepare(`INSERT INTO items(hid,kind,id,data,del,rev,by) VALUES(?,?,?,?,?,(SELECT rev FROM households WHERE id=?),?)
    ON CONFLICT(hid,kind,id) DO UPDATE SET data=excluded.data, del=excluded.del, rev=excluded.rev, by=excluded.by`)
    .bind(hid, kind, id, data == null ? 'null' : JSON.stringify(data), data == null ? 1 : 0, hid, uid);
}
async function writeItems(env, hid, uid, ops) {
  if (!ops.length) return (await env.DB.prepare('SELECT rev FROM households WHERE id=?').bind(hid).first()).rev;
  const stmts = [env.DB.prepare('UPDATE households SET rev=rev+1 WHERE id=?').bind(hid), ...ops.map(o => upsert(env, hid, uid, o.k, o.id, o.d))];
  for (let i = 0; i < stmts.length; i += 400) await env.DB.batch(stmts.slice(i, i + 400)); // D1 batches run as one transaction
  return (await env.DB.prepare('SELECT rev FROM households WHERE id=?').bind(hid).first()).rev;
}
async function materialize(env, hid) { // create the auto-debits that are due (cheap: reads categories + accounts only)
  const S = emptyState();
  const { results } = await env.DB.prepare("SELECT kind,id,data FROM items WHERE hid=? AND kind IN ('cat','account') AND del=0").bind(hid).all();
  for (const r of results) S[r.kind].set(r.id, JSON.parse(r.data));
  const candidates = dueAutoTx(S, todayISO(), new Set());
  if (!candidates.length) return 0;
  const known = new Set();
  for (let i = 0; i < candidates.length; i += 90) {
    const chunk = candidates.slice(i, i + 90);
    const q = await env.DB.prepare(`SELECT id FROM items WHERE hid=? AND kind='tx' AND id IN (${chunk.map(() => '?').join(',')})`).bind(hid, ...chunk.map(c => c.id)).all();
    q.results.forEach(r => known.add(r.id)); // includes deleted ones: a deleted auto-debit stays deleted
  }
  const due = candidates.filter(c => !known.has(c.id));
  if (due.length) await writeItems(env, hid, 'auto', due.map(x => ({ k: 'tx', ...x })));
  return due.length;
}

function cleanTx(d, me, prev) {
  const t = {
    date: /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : todayISO(),
    amt: Number.isInteger(d.amt) ? d.amt : bad('Montant invalide'),
    acct: String(d.acct || ''), cat: d.cat == null ? null : String(d.cat),
    payee: String(d.payee || '').slice(0, 80), memo: String(d.memo || '').slice(0, 200),
    by: prev?.by || (me.role === 'admin' && d.by ? String(d.by) : me.id),
  };
  if (d.to) { t.to = String(d.to); t.cat = null; t.amt = Math.abs(t.amt); }
  if (d.auto) t.auto = 1;
  if (d.review) t.review = 1;
  if (d.clear) t.clear = 1;
  return t;
}

async function applyOps(env, me, ops) {
  if (!Array.isArray(ops) || ops.length > 2000) bad('Requête invalide');
  const { S } = await loadState(env, me.hid);
  let users = null;
  const householdIds = async () => users ??= new Set((await env.DB.prepare('SELECT id FROM users WHERE hid=?').bind(me.hid).all()).results.map(r => r.id));
  const out = [];
  for (const o of ops) {
    if (!KINDS.includes(o.k) || !ID_RE.test(String(o.id))) bad('Élément invalide');
    let d = o.d;
    if (d != null && (typeof d !== 'object' || Array.isArray(d) || JSON.stringify(d).length > 4000)) bad('Élément trop grand');
    const prev = S[o.k].get(o.id);
    if (o.k === 'trip' || o.k === 'texp') { // trips live outside the budgets: shared by their members list
      d = await checkTripOp(o, d, prev, S, me, householdIds);
      out.push({ k: o.k, id: String(o.id), d: d ?? null });
      d ? S[o.k].set(o.id, d) : S[o.k].delete(o.id);
      continue;
    }
    const scope = d ? ownerOf(d) : ownerOf(prev); // '' = family budget, userId = that person's private budget
    // 1. A private budget is written by its owner only, and an item never moves between budgets.
    if (prev && ownerOf(prev) !== scope) bad('Accès refusé', 403);
    if (scope && scope !== me.id) bad('Accès refusé', 403);
    // 2. Family budget: the admin does everything; a member only adds expenses to shared envelopes.
    if (!scope && me.role !== 'admin') {
      if (o.k !== 'tx') bad('Seul l’administrateur peut modifier le budget de la famille.', 403);
      if (prev && prev.by !== me.id && !S.cat.get(prev.cat)?.shared) bad('Accès refusé', 403);
      if (d && d.cat != null && !S.cat.get(d.cat)?.shared) bad('Cette enveloppe n’est pas partagée avec vous.', 403);
    }
    // 3. References stay inside the same budget (no peeking at or spending from someone else's).
    if (d) {
      const same = (kind, id) => !id || !S[kind].has(id) || ownerOf(S[kind].get(id)) === scope;
      if (o.k === 'cat' && !same('group', d.group)) bad('Groupe invalide');
      if (o.k === 'assign' && !same('cat', d.cat)) bad('Catégorie invalide');
      if (o.k === 'tx' && ((d.cat !== 'income' && !same('cat', d.cat)) || !same('account', d.acct) || !same('account', d.to))) bad('Catégorie ou compte invalide');
    }
    if (o.k === 'tx' && d) d = cleanTx(d, me, prev);
    if (o.k === 'assign' && d) d = { ym: String(d.ym).slice(0, 7), cat: String(d.cat), amt: Number.isInteger(d.amt) ? d.amt : bad('Montant invalide') };
    if (d && scope) d = { ...d, owner: scope };
    out.push({ k: o.k, id: String(o.id), d: d ?? null });
    d ? S[o.k].set(o.id, d) : S[o.k].delete(o.id);
  }
  return writeItems(env, me.hid, me.id, out);
}

const isDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
async function checkTripOp(o, d, prev, S, me, householdIds) {
  const member = t => !!t && (t.members || []).includes(me.id);
  if (o.k === 'trip') {
    if (prev && !member(prev)) bad('Ce voyage n’est pas partagé avec vous.', 403);
    if (!d) return null; // any member can delete the trip
    const ids = await householdIds();
    const members = [...new Set((Array.isArray(d.members) ? d.members : []).map(String))].filter(id => ids.has(id));
    if (!members.includes(me.id)) members.unshift(me.id);
    if (!isDay(d.start) || !isDay(d.end) || d.end < d.start) bad('Dates du voyage invalides');
    if (!Number.isInteger(d.budget) || d.budget < 0) bad('Budget invalide');
    const rate = Number(d.rate);
    return { name: String(d.name || 'Voyage').slice(0, 60), start: d.start, end: d.end, budget: d.budget,
      cur: String(d.cur || 'DH').slice(0, 8), rate: Number.isFinite(rate) && rate > 0 ? rate : null, members, by: prev?.by || me.id };
  }
  const tripOf = x => x && S.trip.get(x.trip);
  if (prev && !member(tripOf(prev))) bad('Accès refusé', 403);
  if (!d) return null;
  const trip = tripOf(d);
  if (!member(trip)) bad('Ce voyage n’est pas partagé avec vous.', 403);
  if (!Number.isInteger(d.amt) || d.amt <= 0) bad('Montant invalide');
  return { trip: String(d.trip), date: isDay(d.date) ? d.date : todayISO(), amt: d.amt,
    cat: TRIP_CATS.some(([k]) => k === d.cat) ? d.cat : 'autre', note: String(d.note || '').slice(0, 120),
    by: trip.members.includes(d.by) ? d.by : me.id, ...(d.whole ? { whole: 1 } : {}) };
}

async function ensurePersonalBudget(env, me) { // members get a private budget with default categories, once
  if (me.role === 'admin') return;
  const flag = `p-${me.id}-seeded`;
  if (await env.DB.prepare("SELECT 1 FROM items WHERE hid=? AND kind='settings' AND id=?").bind(me.hid, flag).first()) return;
  await writeItems(env, me.hid, me.id, seedPersonal(me.id));
}

async function stateFor(env, me, since) {
  await ensurePersonalBudget(env, me);
  await materialize(env, me.hid);
  const hh = await env.DB.prepare('SELECT rev, name FROM households WHERE id=?').bind(me.hid).first();
  const { results } = await env.DB.prepare('SELECT kind,id,data,del FROM items WHERE hid=? AND rev>?').bind(me.hid, since || 0).all();
  let items = results.map(r => ({ k: r.kind, id: r.id, d: r.del ? null : JSON.parse(r.data) }));
  const cats = (await env.DB.prepare("SELECT id,data,del FROM items WHERE hid=? AND kind='cat'").bind(me.hid).all()).results
    .map(r => ({ id: r.id, d: r.del ? null : JSON.parse(r.data) }));
  const sharedIds = new Set(cats.filter(c => c.d && !c.d.owner && c.d.shared).map(c => c.id));
  const trips = new Map((await env.DB.prepare("SELECT id,data FROM items WHERE hid=? AND kind='trip' AND del=0").bind(me.hid).all()).results
    .map(r => [r.id, JSON.parse(r.data)]));
  items = items.filter(i => i.d == null || canSeeItem(i.k, i.d, me, id => sharedIds.has(id), id => trips.get(id)?.members));
  // a trip that is no longer shared with this person disappears from their device
  const seenTrips = new Set(items.filter(i => i.k === 'trip').map(i => i.id));
  for (const [id, t] of trips) if (!t.members?.includes(me.id) && !seenTrips.has(id)) items.push({ k: 'trip', id, d: null });
  if (me.role !== 'admin') { // family envelopes that stopped being shared disappear from the member's device
    const present = new Set(items.filter(i => i.k === 'cat').map(i => i.id));
    for (const c of cats) if (c.d && !c.d.owner && !c.d.shared && !present.has(c.id)) items.push({ k: 'cat', id: c.id, d: null });
  }
  const members = (await env.DB.prepare('SELECT id,name,role,color,username FROM users WHERE hid=? ORDER BY created_at').bind(me.hid).all()).results;
  return { rev: hh.rev, full: !since, items, me: publicUser(me), members, household: hh.name };
}

/* ---------- routes ---------- */
async function api(req, env, path) {
  const method = req.method;
  const body = method === 'POST' ? await req.json().catch(() => ({})) : {};
  const ip = req.headers.get('cf-connecting-ip') || 'local';

  if (path === 'status') {
    const u = await currentUser(req, env);
    const any = await env.DB.prepare('SELECT 1 FROM users LIMIT 1').first();
    return json({ needsSetup: !any, user: u ? publicUser(u) : null });
  }

  if (path === 'setup' && method === 'POST') {
    await limit(env, 'setup:' + ip);
    if (await env.DB.prepare('SELECT 1 FROM users LIMIT 1').first()) bad('Déjà configuré', 409);
    if (!env.SETUP_TOKEN || !safeEq(String(body.token || ''), env.SETUP_TOKEN)) bad('Code de configuration incorrect', 403);
    checkUsername(body.username); checkPassword(body.password);
    const hid = 'h' + randHex(6), id = 'u' + randHex(6), salt = randHex(16);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO households(id,name,rev,created_at) VALUES(?,?,0,?)').bind(hid, 'Budget de la maison', now()),
      env.DB.prepare('INSERT INTO users(id,hid,username,name,role,color,pw,salt,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .bind(id, hid, body.username, String(body.name || body.username).slice(0, 30), 'admin', '#2f6f5e', await pbkdf2(body.password, salt), salt, now()),
    ]);
    await writeItems(env, hid, id, seedItems());
    return json({ ok: true }, 200, { 'set-cookie': await newSession(env, id) });
  }

  if (path === 'login' && method === 'POST') {
    await limit(env, 'login:' + ip);
    const u = await env.DB.prepare('SELECT * FROM users WHERE username=?').bind(String(body.username || '').toLowerCase().trim()).first();
    if (!u || !safeEq(await pbkdf2(String(body.password || ''), u.salt), u.pw)) bad('Identifiant ou mot de passe incorrect', 401);
    return json({ ok: true }, 200, { 'set-cookie': await newSession(env, u.id) });
  }

  if (path === 'join' && method === 'POST') {
    await limit(env, 'join:' + ip);
    const inv = await env.DB.prepare('SELECT * FROM invites WHERE hash=? AND expires>?').bind(await sha256(String(body.code || '').trim().toUpperCase()), now()).first();
    if (!inv) bad('Invitation invalide ou expirée', 403);
    checkUsername(body.username); checkPassword(body.password);
    if (await env.DB.prepare('SELECT 1 FROM users WHERE username=?').bind(body.username).first()) bad("Ce nom d'utilisateur est déjà pris", 409);
    const id = 'u' + randHex(6), salt = randHex(16);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users(id,hid,username,name,role,color,pw,salt,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .bind(id, inv.hid, body.username, inv.name, inv.role, '#c2577a', await pbkdf2(body.password, salt), salt, now()),
      env.DB.prepare('DELETE FROM invites WHERE hash=?').bind(inv.hash),
    ]);
    return json({ ok: true }, 200, { 'set-cookie': await newSession(env, id) });
  }

  // ----- token endpoints (iOS Shortcuts, frigo board) -----
  if (path === 'quick' && method === 'POST') {
    const me = await tokenUser(req, env, 'quick');
    const { S } = await loadState(env, me.hid);
    let amt = null, payee = String(body.payee || '');
    if (body.amount != null && String(body.amount).trim() !== '') {
      const raw = String(body.amount).trim(), v = Math.abs(parseAmount(raw.replace(/^[+-]/, '')));
      amt = body.income || raw.startsWith('+') ? v : -v;
    } else if (body.text) { const p = parseBankText(body.text); if (p) amt = p.amt; }
    if (body.text && !payee) payee = parseBankText(body.text)?.payee || '';
    if (amt == null || !Number.isFinite(amt) || !amt) bad('Montant introuvable');
    // Where can this person put it? Their private budget (if they have one) first, then the family budget.
    const mine = me.role === 'admin' ? '' : me.id;
    const P = scopeState(S, mine), F = scopeState(S, '');
    const famOk = c => me.role === 'admin' || !!c?.shared;
    const byName = (state, n, ok = () => true) => [...state.cat].find(([, c]) => !c.hidden && norm(c.name) === n && ok(c))?.[0] || null;
    let cat = null;
    if (body.category) { const n = norm(body.category); cat = byName(P, n) || (mine ? byName(F, n, famOk) : null); }
    if (amt > 0 && !cat) cat = 'income';
    if (!cat) { const g = guessCategory(scopeState(S, mine), payee) || (mine ? guessCategory(F, payee) : null); if (g && (P.cat.has(g) || famOk(F.cat.get(g)))) cat = g; }
    const scope = cat && cat !== 'income' && F.cat.has(cat) && mine ? '' : mine;
    const SC = scope ? P : F;
    let acct = '';
    if (body.account) { const n = norm(body.account); acct = [...SC.account].find(([, a]) => norm(a.name) === n)?.[0] || ''; }
    acct ||= [...SC.account].filter(([, a]) => !a.hidden).sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0))[0]?.[0] || '';
    const id = 't' + randHex(6);
    const d = { date: body.date || todayISO(), amt, acct, cat, payee: payee || 'Sans libellé', memo: String(body.memo || body.text || '').slice(0, 200), review: 1 };
    if (scope) d.owner = scope;
    await applyOps(env, me, [{ k: 'tx', id, d }]);
    const r = compute(SC, ymOf(d.date)), c = cat && r.cats.get(cat);
    const left = c ? c.available + amt : null;
    return json({ ok: true, id, amount: amt / 100, category: cat ? (S.cat.get(cat)?.name || 'Revenu') : 'À catégoriser',
      message: c ? `${S.cat.get(cat).name} : il reste ${dh(left).replace(/\u00a0/g, ' ')}` : 'Ajouté — à catégoriser dans l’app' });
  }

  if (path === 'board' && method === 'GET') {
    const me = await tokenUser(req, env, 'board');
    await materialize(env, me.hid);
    const S = scopeState((await loadState(env, me.hid)).S, ''); // family budget only, never a private one
    const ym = ymOf(todayISO()), r = compute(S, ym);
    const isAdmin = me.role === 'admin';
    const envelopes = catsInOrder(S).filter(c => !c.hidden && (c.shared || (isAdmin && new URL(req.url).searchParams.get('all'))))
      .map(c => { const x = r.cats.get(c.id); return { name: c.name, available: x.available / 100, funded: x.funded / 100, spent: x.spent / 100, perDay: r.days && x.available > 0 ? Math.floor(x.available / r.days) / 100 : 0 }; });
    return json({ month: ym, daysLeft: r.days, readyToAssign: isAdmin ? r.rta / 100 : undefined, envelopes,
      upcoming: isAdmin ? upcomingAuto(S).map(u => ({ name: u.name, amount: u.amt / 100, date: u.date })) : undefined },
      200, { 'access-control-allow-origin': '*' });
  }

  // ----- session endpoints -----
  const me = await currentUser(req, env);
  if (!me) bad('Non connecté', 401);
  if (method === 'POST' && req.headers.get('x-budget') !== '1') bad('Requête refusée', 403); // CSRF guard

  if (path === 'state') return json(await stateFor(env, me, Number(new URL(req.url).searchParams.get('since')) || 0));
  if (path === 'ops' && method === 'POST') return json({ rev: await applyOps(env, me, body.ops) });

  if (path === 'logout' && method === 'POST') {
    const m = (req.headers.get('cookie') || '').match(/sid=([a-f0-9]{64})/);
    if (m) await env.DB.prepare('DELETE FROM sessions WHERE hash=?').bind(await sha256(m[1])).run();
    return json({ ok: true }, 200, { 'set-cookie': 'sid=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0' });
  }
  if (path === 'password' && method === 'POST') {
    await limit(env, 'pw:' + me.id);
    if (!safeEq(await pbkdf2(String(body.current || ''), me.salt), me.pw)) bad('Mot de passe actuel incorrect', 403);
    checkPassword(body.next);
    const salt = randHex(16);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET pw=?, salt=? WHERE id=?').bind(await pbkdf2(body.next, salt), salt, me.id),
      env.DB.prepare('DELETE FROM sessions WHERE uid=?').bind(me.id),
    ]);
    return json({ ok: true }, 200, { 'set-cookie': await newSession(env, me.id) });
  }
  if (path === 'profile' && method === 'POST') {
    const name = String(body.name || '').trim().slice(0, 30); if (!name) bad('Nom requis');
    await env.DB.prepare('UPDATE users SET name=?, color=? WHERE id=?').bind(name, /^#[0-9a-f]{6}$/i.test(body.color) ? body.color : me.color, me.id).run();
    return json({ ok: true });
  }

  // ----- admin only -----
  if (me.role !== 'admin') bad('Réservé à l’administrateur', 403);
  if (path === 'invite' && method === 'POST') {
    const code = [...crypto.getRandomValues(new Uint8Array(8))].map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
    const role = body.role === 'admin' ? 'admin' : 'member';
    await env.DB.prepare('INSERT INTO invites(hash,hid,name,role,expires) VALUES(?,?,?,?,?)').bind(await sha256(code), me.hid, String(body.name || 'Partenaire').slice(0, 30), role, now() + 7 * 864e5).run();
    return json({ code });
  }
  if (path === 'member' && method === 'POST') {
    const u = await env.DB.prepare('SELECT * FROM users WHERE id=? AND hid=?').bind(body.id, me.hid).first();
    if (!u || u.id === me.id) bad('Membre introuvable', 404);
    if (body.remove) { await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE uid=?').bind(u.id), env.DB.prepare('DELETE FROM tokens WHERE uid=?').bind(u.id), env.DB.prepare('DELETE FROM users WHERE id=?').bind(u.id)]); return json({ ok: true }); }
    await env.DB.prepare('UPDATE users SET role=? WHERE id=?').bind(body.role === 'admin' ? 'admin' : 'member', u.id).run();
    return json({ ok: true });
  }
  if (path === 'tokens' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT t.id,t.name,t.scope,t.created,t.last_used,u.name AS user FROM tokens t JOIN users u ON u.id=t.uid WHERE t.hid=? ORDER BY t.created').bind(me.hid).all();
    return json({ tokens: results });
  }
  if (path === 'tokens' && method === 'POST') {
    if (body.remove) { await env.DB.prepare('DELETE FROM tokens WHERE id=? AND hid=?').bind(body.remove, me.hid).run(); return json({ ok: true }); }
    const scope = ['quick', 'board'].includes(body.scope) ? body.scope : 'quick';
    const owner = body.user ? await env.DB.prepare('SELECT id FROM users WHERE id=? AND hid=?').bind(body.user, me.hid).first() : me;
    if (!owner) bad('Membre introuvable', 404);
    const token = 'bt_' + randHex(20);
    await env.DB.prepare('INSERT INTO tokens(hash,id,hid,uid,name,scope,created) VALUES(?,?,?,?,?,?,?)').bind(await sha256(token), 'k' + randHex(5), me.hid, owner.id, String(body.name || scope).slice(0, 40), scope, now()).run();
    return json({ token });
  }
  bad('Introuvable', 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      if (req.method === 'OPTIONS') return new Response(null, { headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST' } });
      try { await ensureSchema(env); return await api(req, env, url.pathname.slice(5).replace(/\/$/, '')); }
      catch (e) { if (e instanceof HttpError) return fail(e.status, e.message); console.error(e); return fail(500, 'Erreur serveur'); }
    }
    return env.ASSETS.fetch(req);
  },
};
