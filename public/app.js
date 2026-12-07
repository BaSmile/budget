import * as C from './core.js';

const DEMO = !!window.BUDGET_DEMO;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const { dh, fmt } = C;

/* ---------- app state ---------- */
let S = C.emptyState(), ME = null, MEMBERS = [], HH = 'Budget', REV = 0;
let queue = [], cur = C.ymOf(C.todayISO()), tab = 'home', dirty = false, showAll = 0, tripId = null;
const filt = { q: '', acct: '', cat: '', by: '' };
const isAdmin = () => ME?.role === 'admin';
/* Two budgets can be on this device: the family budget (items without owner) and, for a member,
   their private budget (owner = their id). P() = the budget this person manages, F() = family. */
let pCache = null, fCache = null;
const SCOPE = () => (isAdmin() ? '' : ME?.id || '');
const P = () => (pCache ??= C.scopeState(S, SCOPE()));
const F = () => (fCache ??= C.scopeState(S, ''));
const resetScopes = () => { pCache = fCache = null; };
const withOwner = (d, owner = SCOPE()) => (owner ? { ...d, owner } : d);
const scopeOfCat = id => (id && id !== 'income' && SCOPE() && F().cat.has(id) ? '' : SCOPE());

/* ---------- backend: real server ---------- */
class ApiError extends Error { constructor(s, m) { super(m); this.status = s; } }
const Remote = {
  async call(path, body, method = body ? 'POST' : 'GET') {
    let r;
    try { r = await fetch('/api/' + path, { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json', 'x-budget': '1' } : {}, body: body ? JSON.stringify(body) : undefined }); }
    catch { throw new ApiError(0, 'Hors ligne'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, j.error || 'Erreur ' + r.status);
    return j;
  },
  status() { return this.call('status'); },
  setup(b) { return this.call('setup', b); }, login(b) { return this.call('login', b); }, join(b) { return this.call('join', b); },
  logout() { return this.call('logout', {}); }, password(b) { return this.call('password', b); }, profile(b) { return this.call('profile', b); },
  state(since) { return this.call('state?since=' + since); }, ops(ops) { return this.call('ops', { ops }); },
  invite(b) { return this.call('invite', b); }, member(b) { return this.call('member', b); },
  tokens() { return this.call('tokens'); }, token(b) { return this.call('tokens', b); },
};

/* ---------- backend: demo (runs entirely in the browser, same rules as the server) ---------- */
const Demo = (() => {
  const KEY = 'budget-demo-v4';
  const users = [{ id: 'u-papa', name: 'Papa', role: 'admin', color: '#2f6f5e', username: 'papa' }, { id: 'u-maman', name: 'Maman', role: 'member', color: '#c2577a', username: 'maman' }];
  let db;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {} };
  const toState = () => { const s = C.emptyState(); for (const [k, m] of Object.entries(db.items)) for (const [id, d] of Object.entries(m)) s[k].set(id, d); return s; };
  const put = (k, id, d) => { db.items[k] ||= {}; if (d == null) { delete db.items[k][id]; db.deleted[k + ':' + id] = 1; } else db.items[k][id] = d; };
  function materialize() {
    const s = toState(), known = new Set([...s.tx.keys(), ...Object.keys(db.deleted).filter(k => k.startsWith('tx:')).map(k => k.slice(3))]);
    for (const x of C.dueAutoTx(s, C.todayISO(), known)) put('tx', x.id, x.d);
  }
  function seed() {
    db = { items: {}, deleted: {}, me: 'u-papa' };
    for (const it of C.seedItems()) put(it.k, it.id, it.d);
    const now = C.ymOf(C.todayISO()), start = C.addMonth(now, -5), today = C.todayISO();
    db.items.cat['c-courses'].target.amt = 300000;
    const autos = { 'c-house': [5, 'Banque – crédit maison'], 'c-creche': [2, 'Crèche Les Petits Pas'], 'c-phone': [10, 'Maroc Telecom'], 'c-fibre': [12, 'Fibre Optique'],
      'c-thermomix': [15, 'Thermomix – crédit'], 'c-youtube': [8, 'YouTube Premium'], 'c-google': [8, 'Google One'], 'c-spotify': [18, 'Spotify'], 'c-claude': [3, 'Claude'], 'c-glovo': [20, 'Glovo Prime'], 'c-decouvert': [1, 'Remboursement découvert'] };
    for (const [cid, [day, payee]] of Object.entries(autos)) { const c = db.items.cat[cid]; c.auto = { day, amt: c.target.amt, acct: 'a-main', payee, from: start }; }
    db.items.cat['c-thermomix'].debt = { balance: 960000, from: start };
    put('group', 'g-save', { name: 'Épargne (exemple)', order: 9 });
    put('cat', 'c-vac', { group: 'g-save', name: 'Vacances d’été', order: 0, target: { type: 'date', amt: 1200000, by: C.addMonth(now, 8) } });
    put('cat', 'c-aid', { group: 'g-save', name: 'Aïd & fêtes', order: 1, target: { type: 'date', amt: 500000, by: C.addMonth(now, 5) } });
    let seedN = 7; const rnd = () => (seedN = (seedN * 9301 + 49297) % 233280) / 233280;
    const shop = [['Marjane', 'u-maman', 380, 560], ['BIM', 'u-maman', 70, 140], ['Carrefour Market', 'u-papa', 220, 380], ['Marché du quartier', 'u-maman', 100, 200], ['Boulangerie', 'u-papa', 20, 50]];
    put('tx', 'rev-1', { date: today, amt: -18900, cat: null, acct: 'a-main', payee: 'PHARMACIE AL AMAL', memo: 'SMS : Paiement de 189,00 MAD chez PHARMACIE AL AMAL', by: 'u-papa', review: 1 });
    for (let m = start; m <= now; m = C.addMonth(m, 1)) {
      const last = m === now ? Number(today.slice(8, 10)) : C.daysInMonth(m), d = n => `${m}-${String(Math.min(n, last)).padStart(2, '0')}`;
      put('tx', 'inc-' + m, { date: d(1), amt: 2100000, cat: 'income', acct: 'a-main', payee: 'Salaire (exemple)', memo: 'Données de démonstration', by: 'u-papa' });
      const s = toState(); for (const p of C.fillPlan(s, m).plan) put('assign', C.assignId(m, p.cat), { ym: m, cat: p.cat, amt: p.newAssigned });
      for (let day = 2; day <= last; day += 3) { const [payee, by, lo, hi] = shop[Math.floor(rnd() * shop.length)]; put('tx', `g-${m}-${day}`, { date: d(day), amt: -Math.round((lo + rnd() * (hi - lo))) * 100, cat: 'c-courses', acct: by === 'u-maman' ? 'a-cash' : 'a-main', payee, memo: '', by }); }
      for (const day of [4, 14, 24]) if (day <= last) put('tx', `f-${m}-${day}`, { date: d(day), amt: -Math.round(300 + rnd() * 90) * 100, cat: 'c-gasoil', acct: 'a-main', payee: 'Afriquia', memo: '', by: 'u-papa' });
      if (20 <= last) put('tx', 'e-' + m, { date: d(20), amt: -Math.round(400 + rnd() * 95) * 100, cat: 'c-eau', acct: 'a-main', payee: 'Redal', memo: '', by: 'u-papa' });
      put('tx', 'cash-' + m, { date: d(2), amt: 150000, to: 'a-cash', acct: 'a-main', cat: null, payee: 'Retrait DAB', memo: '', by: 'u-papa' });
    }
    // trips (shared by both): one in progress, one coming
    const tstart = C.addDays(today, -2);
    put('trip', 'trip-demo', { name: 'Lisbonne (exemple)', start: tstart, end: C.addDays(tstart, 6), budget: 300000, cur: 'EUR', rate: 10.8, members: ['u-papa', 'u-maman'], by: 'u-papa' });
    [['vol', C.addDays(tstart, -40), 46000, 'transport', 'Billets d’avion', 'u-papa', 1], ['hotel', C.addDays(tstart, -20), 84000, 'logement', 'Hôtel 7 nuits', 'u-maman', 1],
     ['d1a', tstart, 4800, 'repas', 'Pastéis de Belém', 'u-maman'], ['d1b', tstart, 9600, 'repas', 'Dîner Alfama', 'u-papa'], ['d1c', tstart, 2400, 'transport', 'Tram 28', 'u-papa'],
     ['d2a', C.addDays(tstart, 1), 3600, 'repas', 'Café', 'u-maman'], ['d2b', C.addDays(tstart, 1), 18000, 'activites', 'Océanarium', 'u-papa'], ['d2c', C.addDays(tstart, 1), 7400, 'repas', 'Time Out Market', 'u-maman'],
     ['d3a', today, 2600, 'repas', 'Petit-déjeuner', 'u-maman'], ['d3b', today, 6500, 'shopping', 'Souvenirs', 'u-maman']]
      .forEach(([k, date, amt, cat, note, by, whole]) => put('texp', 'te-' + k, { trip: 'trip-demo', date, amt, cat, note, by, ...(whole ? { whole: 1 } : {}) }));
    put('trip', 'trip-soon', { name: 'Week-end à Chefchaouen', start: C.addDays(today, 24), end: C.addDays(today, 26), budget: 250000, cur: 'DH', rate: null, members: ['u-papa', 'u-maman'], by: 'u-maman' });
    // Maman's private budget (only she sees it)
    for (const it of C.seedPersonal('u-maman')) put(it.k, it.id, it.d);
    const pm = 'p-u-maman-', own = d => ({ ...d, owner: 'u-maman', by: 'u-maman' });
    put('tx', 'm-inc', own({ date: `${now}-01`, amt: 600000, cat: 'income', acct: pm + 'compte', payee: 'Salaire (exemple)', memo: 'Données de démonstration' }));
    const mplan = { resto: 60000, transport: 50000, tel: 20000, vet: 100000, soins: 80000, loisirs: 50000, cadeaux: 40000, imprevus: 100000, projets: 100000 };
    for (const [k, amt] of Object.entries(mplan)) put('assign', C.assignId(now, pm + k), { ym: now, cat: pm + k, amt, owner: 'u-maman' });
    [['resto', 'Café Maure', 4500, 2], ['soins', 'Pharmacie', 12000, 3], ['vet', 'Zara', 39900, 3], ['transport', 'Careem', 3500, 1]].forEach(([k, payee, amt, day], n) =>
      put('tx', 'm-t' + n, own({ date: `${now}-${String(Math.min(day, Number(today.slice(8, 10)))).padStart(2, '0')}`, amt: -amt, cat: pm + k, acct: pm + 'compte', payee, memo: '' })));
    materialize();
    save();
  }
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch {}
  if (!db?.items) seed();
  const me = () => users.find(u => u.id === db.me);
  return {
    users, reset() { seed(); }, switchUser() { db.me = db.me === 'u-papa' ? 'u-maman' : 'u-papa'; save(); },
    async status() { return { needsSetup: false, user: me() }; },
    async state() {
      materialize(); save();
      const s = toState(), u = me(), shared = id => !!s.cat.get(id)?.shared, items = [];
      const tm = id => s.trip.get(id)?.members;
      for (const [k, m] of Object.entries(db.items)) for (const [id, d] of Object.entries(m)) if (C.canSeeItem(k, d, u, shared, tm)) items.push({ k, id, d });
      return { rev: 1, full: true, items, me: u, members: users, household: 'Budget de la maison · démo' };
    },
    async ops(ops) {
      const s = toState(), u = me();
      for (const o of ops) {
        if (o.k === 'trip' || o.k === 'texp') { // same rule as the server: members of the trip only
          const tripOf = x => x && (o.k === 'trip' ? x : s.trip.get(x.trip));
          const ok = x => !x || (tripOf(x)?.members || []).includes(u.id);
          if (!ok(s[o.k].get(o.id)) || (o.d && o.k === 'texp' && !ok(o.d))) throw new ApiError(403, 'Ce voyage n’est pas partagé avec vous.');
          let d = o.d; if (d && o.k === 'trip' && !d.members.includes(u.id)) d = { ...d, members: [u.id, ...d.members] };
          put(o.k, o.id, d); if (d) s[o.k].set(o.id, d); else s[o.k].delete(o.id); continue;
        }
        const prevItem = s[o.k].get(o.id), scope = o.d ? C.ownerOf(o.d) : C.ownerOf(prevItem);
        if ((prevItem && C.ownerOf(prevItem) !== scope) || (scope && scope !== u.id)) throw new ApiError(403, 'Accès refusé');
        if (!scope && u.role !== 'admin') {
          if (o.k !== 'tx') throw new ApiError(403, 'Seul l’administrateur peut modifier le budget de la famille.');
          const prev = s.tx.get(o.id);
          if (prev && prev.by !== u.id && !s.cat.get(prev.cat)?.shared) throw new ApiError(403, 'Accès refusé');
          if (o.d && o.d.cat != null && !s.cat.get(o.d.cat)?.shared) throw new ApiError(403, 'Enveloppe non partagée');
        }
        let d = o.d; if (o.k === 'tx' && d) d = { ...d, by: s.tx.get(o.id)?.by || d.by || u.id };
        put(o.k, o.id, d); if (d) s[o.k].set(o.id, d); else s[o.k].delete(o.id);
      }
      save(); return { rev: 1 };
    },
    async invite() { return { code: 'DEMO2026' }; }, async member() { return { ok: true }; },
    async tokens() { return { tokens: [] }; }, async token() { return { token: 'bt_' + '0'.repeat(40) + ' (démo)' }; },
    async password() { return { ok: true }; }, async profile() { return { ok: true }; }, async logout() { location.reload(); },
  };
})();
const B = DEMO ? Demo : Remote;

/* ---------- sync ---------- */
const cacheKey = () => 'budget-cache-' + ME?.id;
function applyLocal(o) { const m = S[o.k]; if (!m) return; resetScopes(); o.d == null ? m.delete(o.id) : m.set(o.id, o.d); }
function saveCache() {
  if (DEMO || !ME) return;
  try { localStorage.setItem(cacheKey(), JSON.stringify({ rev: REV, me: ME, members: MEMBERS, hh: HH, items: C.KINDS.flatMap(k => [...S[k]].map(([id, d]) => ({ k, id, d }))) })); localStorage.setItem('budget-queue', JSON.stringify(queue)); } catch {}
}
function loadCache(uid) {
  try { const c = JSON.parse(localStorage.getItem('budget-cache-' + uid)); if (!c) return false; S = C.emptyState(); resetScopes(); c.items.forEach(applyLocal); REV = c.rev; ME = c.me; MEMBERS = c.members; HH = c.hh; queue = JSON.parse(localStorage.getItem('budget-queue') || '[]'); queue.forEach(applyLocal); return true; } catch { return false; }
}
function setSync(state) { const el = $('#sync'); el.className = 'sync ' + (state || ''); el.title = { '': 'Synchronisé', pending: 'Synchronisation…', off: 'Hors ligne — les changements seront envoyés plus tard' }[state || '']; }

async function pull(full = false) {
  try {
    const res = await B.state(full ? 0 : REV);
    if (res.full) { S = C.emptyState(); resetScopes(); }
    res.items.forEach(applyLocal);
    REV = res.rev; ME = res.me; MEMBERS = res.members; HH = res.household || HH;
    queue.forEach(applyLocal);
    saveCache(); setSync(queue.length ? 'pending' : '');
    if (res.full || res.items.length) softRender();
  } catch (e) { if (e.status === 401) return showAuth('login'); setSync('off'); }
}
let flushing = false, flushTimer = 0;
function push(ops) {
  if (!ops.length) return;
  ops.forEach(applyLocal); queue.push(...ops); saveCache(); setSync('pending'); render();
  clearTimeout(flushTimer); flushTimer = setTimeout(flush, 350);
}
async function flush() {
  if (flushing || !queue.length) return; flushing = true;
  const batch = queue.slice(0, 500);
  try {
    await B.ops(batch); queue.splice(0, batch.length); saveCache();
    setSync(queue.length ? 'pending' : '');
    if (queue.length) setTimeout(flush, 50); else if (DEMO) await pull(true);
  } catch (e) {
    if (e.status === 401) { flushing = false; return showAuth('login'); }
    if (e.status >= 400) { toast(e.message); queue.splice(0, batch.length); saveCache(); await pull(true); }
    else { setSync('off'); setTimeout(flush, 5000); }
  } finally { flushing = false; }
}
function softRender() { // don't redraw under the user's fingers
  const a = document.activeElement;
  if (a && $('#view').contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName)) { dirty = true; return; }
  if (document.querySelector('.sheet-bg')) { dirty = true; return; }
  render();
}
document.addEventListener('focusout', () => setTimeout(() => { if (dirty && !document.querySelector('.sheet-bg')) { dirty = false; render(); } }, 50));
setInterval(() => { if (ME && document.visibilityState === 'visible') { pull(); flush(); } }, 15000);
document.addEventListener('visibilitychange', () => { if (ME && document.visibilityState === 'visible') pull(); });
addEventListener('online', () => flush());

/* ---------- helpers ---------- */
const monthName = ym => { const [y, m] = ym.split('-').map(Number); return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, 1)); };
const shortMonth = ym => { const [y, m] = ym.split('-').map(Number); return new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, 1)); };
const dayName = iso => { const [y, m, d] = iso.split('-').map(Number); return new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d)); };
const member = id => MEMBERS.find(m => m.id === id) || (id === 'auto' ? { name: 'Prélèvements auto', color: '#7d8782' } : { name: '?', color: '#999' });
const avatar = (id, cls = 'sm') => { const m = member(id); return `<span class="avatar ${cls}" style="background:${esc(m.color)}" title="${esc(m.name)}">${id === 'auto' ? '↻' : esc(m.name.slice(0, 1).toUpperCase())}</span>`; };
const catName = id => id === 'income' ? 'Revenu' : S.cat.get(id)?.name || 'À catégoriser';
const acctName = id => S.account.get(id)?.name || '—';
const evalAmt = s => { // "500+200" works, like YNAB
  const t = String(s).replace(/[\s  ]|dh/gi, '').replace(/,/g, '.');
  if (!t) return 0;
  if (!/^[-+]?[\d.]+([-+][\d.]+)*$/.test(t)) return NaN;
  return Math.round(t.split(/(?=[-+])/).reduce((s, x) => s + Number(x), 0) * 100);
};
let toastT; function toast(msg) { document.querySelector('.toast')?.remove(); const el = document.createElement('div'); el.className = 'toast'; el.textContent = msg; document.body.append(el); clearTimeout(toastT); toastT = setTimeout(() => el.remove(), 3200); }
const visibleCats = (st = P()) => C.catsInOrder(st).filter(c => !c.hidden);
const catOptions = (sel, { income = false, none = false, family = true } = {}) => {
  let h = none ? `<option value="">À catégoriser</option>` : '';
  if (income) h += `<option value="income" ${sel === 'income' ? 'selected' : ''}>💰 Revenu (à assigner)</option>`;
  const groups = (st, label = '') => {
    for (const g of C.sorted(st.group)) {
      const cs = visibleCats(st).filter(c => c.group === g.id); if (!cs.length) continue;
      h += `<optgroup label="${esc(label + g.name)}">` + cs.map(c => `<option value="${c.id}" ${sel === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('') + '</optgroup>';
    }
  };
  groups(P());
  if (family && SCOPE()) groups(F(), '👥 Famille · '); // a member can also spend from the shared envelopes
  return h;
};
const acctOptions = (sel, scope = SCOPE()) => C.sorted(scope ? P().account : F().account).filter(a => !a.hidden || a.id === sel).map(a => `<option value="${a.id}" ${sel === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
const defaultAcctFor = scope => scope || !SCOPE() ? C.firstAccount(scope ? P() : F()) : (C.sorted(F().account).find(a => a.type === 'cash' && !a.hidden)?.id || C.firstAccount(F()));
/* Saving a transaction: if its category moved it to the other budget, it becomes a new item there. */
const saveTxOps = (id, prev, d) => {
  if (prev && C.ownerOf(prev) !== C.ownerOf(d)) return [{ k: 'tx', id: 't' + C.uid(), d }, { k: 'tx', id, d: null }];
  return [{ k: 'tx', id: id || 't' + C.uid(), d }];
};
const envState = (x, r) => { // pace-aware: 30 % left with 3 days to go is fine, 30 % left on the 5th is not
  const pct = x.funded > 0 ? Math.max(0, Math.min(1, x.available / x.funded)) : (x.available > 0 ? 1 : 0);
  if (x.available < 0) return { pct, cls: 'bad', label: '⚠ Dépassé' };
  if (x.available === 0) return { pct, cls: 'bad', label: '● Vide' };
  const live = r && r.days && cur === C.ymOf(C.todayISO());
  const ratio = live ? pct / (r.days / C.daysInMonth(cur)) : pct / .5;
  if (ratio >= .9) return { pct, cls: '', label: live ? '✓ Bon rythme' : '✓ OK' };
  if (ratio >= .5) return { pct, cls: 'warn', label: '● Attention' };
  return { pct, cls: 'bad', label: '● Ralentir' };
};
const availPill = x => {
  if (x.available < 0) return `<span class="pill bad num">⚠ ${dh(x.available)}</span>`;
  if (x.status === 'under') return `<span class="pill warn num">${dh(x.available)}</span>`;
  if (x.available > 0) return `<span class="pill good num">${dh(x.available)}</span>`;
  return `<span class="pill zero num">${dh(0)}</span>`;
};
const targetProgress = (c, x) => { // how much of this month's target is funded, 0..1
  const t = c.target; if (!t?.amt) return null;
  if (x.need <= 0) return 1;
  const done = t.type === 'refill' ? Math.max(0, x.carry) + x.assigned : x.assigned;
  return Math.max(0, Math.min(1, done / (done + x.need)));
};
const targetHint = c => {
  const t = c.target; if (!t?.amt) return '';
  if (t.type === 'refill') return `Avoir ${dh(t.amt)} / mois`;
  if (t.type === 'date') return `${dh(t.amt)} pour ${monthName(t.by || cur)}`;
  return `${dh(t.amt)} / mois`;
};

/* ---------- shell ---------- */
const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  budget: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M8 15h3"/>',
  tx: '<path d="M4 7h13l-3-3M20 17H7l3 3"/>',
  reports: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  trips: '<path d="M10.5 13.5 3 11l1.5-1.5 7 1 4-4.5c.8-.8 2.2-.8 3 0s.8 2.2 0 3l-4.5 4 1 7L13.5 21 11 13.5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};
const TABS = () => [['home', 'Accueil'], ['budget', isAdmin() ? 'Budget' : 'Mon budget'], ['tx', 'Opérations'], ['trips', 'Voyages'], ['reports', 'Rapports'], ['settings', 'Réglages']];

function render() {
  if (!ME) return;
  if (!TABS().some(([k]) => k === tab)) tab = 'home';
  $('#tabs').innerHTML = TABS().map(([k, l]) => `<button data-tab="${k}" aria-selected="${k === tab}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>${l}</button>`).join('');
  $('#hhName').textContent = HH;
  $('#monthLabel').textContent = innerWidth < 600 ? `${shortMonth(cur)} ${cur.slice(0, 4)}` : monthName(cur);
  $('#todayM').classList.toggle('hide', cur === C.ymOf(C.todayISO()));
  $('#monthbar').classList.toggle('hide', tab === 'settings' || tab === 'trips');
  const mb = $('#meBtn'); mb.textContent = ME.name.slice(0, 1).toUpperCase(); mb.style.background = ME.color;
  if (DEMO) { const d = $('#demoSwitch'); d.classList.remove('hide'); d.textContent = isAdmin() ? '👁 Voir comme Maman' : '👁 Revenir à Papa'; }
  const v = $('#view');
  v.innerHTML = { home: viewHome, budget: viewBudget, tx: viewTx, trips: viewTrips, reports: viewReports, settings: viewSettings }[tab]();
  if (tab === 'reports') mountCharts();
}

/* ---------- Accueil ---------- */
function envelopeCard(c, r) {
  const x = r.cats.get(c.id), { pct, cls, label } = envState(x, r);
  const perDay = r.days && x.available > 0 ? Math.floor(x.available / r.days / 100) * 100 : 0;
  const status = `<span class="pill ${cls || 'good'}">${label}</span>`;
  return `<button class="env" data-addcat="${c.id}">
    <div class="name">${esc(c.name)}<span class="spacer"></span>${status}</div>
    <div class="left num">${fmt(x.available)} <small>DH ${x.available < 0 ? 'de trop' : 'restants'}</small></div>
    <div class="gauge ${cls}" role="img" aria-label="${Math.round(pct * 100)} % restant"><i style="width:${Math.round(pct * 100)}%"></i></div>
    <div class="meta"><span>Dépensé ${dh(x.spent)} sur ${dh(x.funded)}</span>${perDay ? `<span class="num">≈ ${dh(perDay)}/jour</span>` : ''}</div>
    <div class="meta"><span class="add">＋ Ajouter une dépense</span>${r.days && cur === C.ymOf(C.todayISO()) ? `<span>${r.days} j restants</span>` : ''}</div>
  </button>`;
}
function feed(limit = 6) {
  const txs = [...S.tx].map(([id, t]) => ({ id, ...t })).filter(t => !t.to).sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)).slice(0, limit);
  if (!txs.length) return `<div class="empty small">Aucune opération pour l’instant.</div>`;
  return `<div class="card feed">${txs.map(t => `<div class="it" data-tx="${t.id}" style="cursor:pointer">${avatar(t.by)}<div style="flex:1;min-width:0"><div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.payee || catName(t.cat))}</div><div class="tiny faint">${esc(member(t.by).name)} · ${esc(catName(t.cat))} · ${esc(dayName(t.date))}</div></div><div class="num" style="font-weight:700;${t.amt > 0 ? 'color:var(--good)' : ''}">${t.amt > 0 ? '+' : ''}${dh(t.amt)}</div></div>`).join('')}</div>`;
}
function viewHome() {
  const r = C.compute(P(), cur), today = C.todayISO();
  const rf = SCOPE() ? C.compute(F(), cur) : r;
  const shared = visibleCats(F()).filter(c => c.shared);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: C.TZ }).format(new Date()));
  let h = `<div class="hello">${hour < 18 ? 'Bonjour' : 'Bonsoir'} ${esc(ME.name)} 👋</div>`;
  if (!isAdmin() && shared.length) { // the family envelopes come first for a member: that is what she checks in the shop
    h += `<p class="muted" style="margin:4px 0 12px">Enveloppes de la famille ${cur === C.ymOf(today) ? 'ce mois-ci' : 'en ' + monthName(cur)} :</p>`;
    h += `<div class="envs">${shared.map(c => envelopeCard(c, rf)).join('')}</div>`;
    h += `<div class="section-title"><h2>Mon budget</h2><span class="small faint">privé, visible par vous seule</span></div>`;
  }
  const rtaCls = r.rta === 0 ? 'zero' : r.rta > 0 ? 'pos' : 'neg';
  const plan = C.fillPlan(P(), cur);
  h += `<div class="rta ${rtaCls}" style="margin-top:14px"><div><div class="lbl">${r.rta === 0 ? '✓ Chaque dirham a un job' : r.rta > 0 ? 'À assigner' : '⚠ Trop assigné'}</div>
    <div class="big num">${dh(r.rta)}</div>
    <div class="sub">${r.rta > 0 ? 'Donnez un job à cet argent avant de le dépenser.' : r.rta < 0 ? 'Retirez de l’argent d’une enveloppe pour revenir à zéro.' : 'Budget équilibré pour l’instant.'}</div></div>
    <span class="spacer"></span>
    ${plan.total > 0 ? `<button class="btn primary" data-act="fill">⚡ Remplir les objectifs · ${dh(plan.total)}</button>` : ''}
    ${r.rta < 0 ? `<button class="btn" data-go="budget">Ouvrir le budget</button>` : ''}</div>`;
  const over = visibleCats().filter(c => r.cats.get(c.id).available < 0);
  const under = visibleCats().filter(c => r.cats.get(c.id).need > 0);
  const review = [...S.tx.values()].filter(t => t.review && (isAdmin() || t.by === ME.id)).length;
  const upcoming = C.upcomingAuto(P(), today, 7);
  const chips = [];
  if (over.length) chips.push(`<button class="chip bad" data-go="budget">⚠ ${over.length} enveloppe${over.length > 1 ? 's' : ''} dépassée${over.length > 1 ? 's' : ''} · ${dh(r.overspent)}</button>`);
  if (under.length) chips.push(`<button class="chip warn" data-go="budget">● ${under.length} objectif${under.length > 1 ? 's' : ''} à financer · ${dh(r.underfunded)}</button>`);
  if (review) chips.push(`<button class="chip info" data-go="tx">✎ ${review} opération${review > 1 ? 's' : ''} à valider</button>`);
  if (chips.length) h += `<div class="alerts" style="margin-top:12px">${chips.join('')}</div>`;
  h += `<div class="tiles" style="margin-top:14px">
    <div class="tile"><div class="k">Revenus du mois</div><div class="v num">${dh(r.incomeThisMonth)}</div></div>
    <div class="tile"><div class="k">Assigné</div><div class="v num">${dh(r.monthAssigned)}</div></div>
    <div class="tile"><div class="k">Dépensé</div><div class="v num">${dh(r.monthSpent)}</div></div></div>`;
  if (isAdmin() && shared.length) h += `<div class="section-title"><h2>Enveloppes partagées</h2><span class="small faint">visibles par toute la famille</span></div><div class="envs">${shared.map(c => envelopeCard(c, rf)).join('')}</div>`;
  if (upcoming.length) h += `<div class="section-title"><h2>Prélèvements des 7 prochains jours</h2></div><div class="card">${upcoming.map(u => `<div class="kv"><span>${esc(u.name)} <span class="faint small">· ${u.inDays === 0 ? 'aujourd’hui' : u.inDays === 1 ? 'demain' : 'dans ' + u.inDays + ' j'}</span></span><b class="num">${dh(u.amt)}</b></div>`).join('')}</div>`;
  h += liveTripCards();
  h += `<div class="section-title"><h2>Activité récente</h2><span class="spacer"></span><button class="link small" data-go="tx">Tout voir</button></div>` + feed(6);
  return h;
}

/* ---------- Budget ---------- */
function viewBudget() {
  const r = C.compute(P(), cur), plan = C.fillPlan(P(), cur);
  const rtaCls = r.rta === 0 ? 'zero' : r.rta > 0 ? 'pos' : 'neg';
  let h = `<div class="rta ${rtaCls}" style="padding:12px 16px;margin-bottom:12px"><div><div class="lbl">${r.rta === 0 ? '✓ Chaque dirham a un job' : r.rta > 0 ? 'À assigner' : '⚠ Trop assigné'}</div><div class="big num" style="font-size:1.6rem">${dh(r.rta)}</div></div><span class="spacer"></span>
    <div class="row wrap">${plan.total > 0 ? `<button class="btn primary sm" data-act="fill">⚡ Remplir les objectifs · ${dh(plan.total)}</button>` : ''}
    <button class="btn sm" data-act="copyprev">↺ Comme ${esc(monthName(C.addMonth(cur, -1)).split(' ')[0])}</button>
    <button class="btn sm" data-act="newcat">＋ Catégorie</button></div></div>`;
  h += `<div class="btable"><div class="bt-row h"><span>Catégorie</span><span class="r">Assigné</span><span class="r spent">Dépensé</span><span class="r">Disponible</span></div>`;
  const groups = C.sorted(P().group);
  for (const g of groups) {
    const cs = C.sorted(P().cat).filter(c => c.group === g.id && !c.hidden); if (!cs.length) continue;
    const tot = cs.reduce((a, c) => { const x = r.cats.get(c.id); a.as += x.assigned; a.sp += x.spent; a.av += x.available; return a; }, { as: 0, sp: 0, av: 0 });
    h += `<div class="bt-row g"><span>${esc(g.name)}</span><span class="r num">${fmt(tot.as)}</span><span class="r num spent">${fmt(tot.sp)}</span><span class="r num">${fmt(tot.av)}</span></div>`;
    for (const c of cs) {
      const x = r.cats.get(c.id), t = targetProgress(c, x);
      const hints = [targetHint(c), x.need > 0 ? `<span class="need">Manque ${dh(x.need)}</span>` : '', c.auto?.amt ? `🔁 le ${c.auto.day}` : '', c.shared ? '👥 partagée' : '', x.debt ? `Reste ${dh(x.debt.remaining)}` : ''].filter(Boolean);
      h += `<div class="bt-row c"><button class="cname" data-cat="${c.id}"><b>${esc(c.name)}</b><span class="hint">${hints.map(s => `<span>${s}</span>`).join('')}</span>
        ${t != null ? `<div class="gauge thin ${t < 1 ? 'warn' : ''}" style="margin-top:5px;max-width:220px"><i style="width:${Math.round(t * 100)}%"></i></div>` : ''}</button>
        <input class="ain num" inputmode="decimal" data-assign="${c.id}" value="${x.assigned ? fmt(x.assigned) : ''}" placeholder="0" aria-label="Assigné à ${esc(c.name)}">
        <span class="r num spent muted">${fmt(x.spent)}</span>
        <button class="avail" data-move="${c.id}" aria-label="Déplacer de l’argent">${availPill(x)}</button></div>`;
    }
  }
  const hidden = C.sorted(P().cat).filter(c => c.hidden);
  h += `</div>`;
  if (hidden.length) h += `<p class="small faint" style="margin-top:12px">Masquées : ${hidden.map(c => `<button class="link small" data-cat="${c.id}">${esc(c.name)}</button>`).join(', ')}</p>`;
  h += `<p class="small faint" style="margin-top:12px">Astuce : tapez <b>500+200</b> dans une case pour additionner. Touchez un montant disponible pour déplacer de l’argent entre enveloppes.</p>`;
  return h;
}

/* ---------- Opérations ---------- */
function viewTx() {
  const r = C.compute(P(), cur);
  let h = '';
  {
    const accts = C.sorted(P().account).filter(a => !a.hidden);
    h += `<div class="accts">${accts.map(a => `<button class="acct ${filt.acct === a.id ? 'on' : ''}" data-acct="${a.id}"><div class="k">${esc(a.name)}</div><div class="v num" style="${(r.balances.get(a.id) || 0) < 0 ? 'color:var(--bad)' : ''}">${dh(r.balances.get(a.id) || 0)}</div></button>`).join('')}
      <button class="acct" data-act="newacct"><div class="k">Nouveau</div><div class="v">＋ Compte</div></button></div>`;
    const rev = [...S.tx].map(([id, t]) => ({ id, ...t })).filter(t => t.review && (isAdmin() || t.by === ME.id)).sort((a, b) => b.date.localeCompare(a.date));
    if (rev.length) h += `<div class="inbox"><div class="row"><h2>✎ À valider</h2><span class="small muted">ajoutées automatiquement (SMS, raccourci…)</span></div>${rev.map(t => `<div class="it"><div style="flex:2 1 180px;min-width:0"><b>${esc(t.payee)}</b> <span class="num" style="font-weight:700">${dh(t.amt)}</span><div class="tiny faint">${esc(dayName(t.date))} · ${esc(member(t.by).name)}</div></div><select class="field" data-revcat="${t.id}">${catOptions(t.cat, { income: true, none: true })}</select><button class="btn sm primary" data-approve="${t.id}">✓ Valider</button></div>`).join('')}</div>`;
  }
  h += `<div class="filters"><input class="field" id="fq" placeholder="🔍 Rechercher (tous les mois)" value="${esc(filt.q)}">
    <select class="field" id="fcat"><option value="">Toutes catégories</option>${catOptions(filt.cat, { income: true })}</select>
    ${isAdmin() && MEMBERS.length > 1 ? `<select class="field" id="fby"><option value="">Tout le monde</option>${MEMBERS.map(m => `<option value="${m.id}" ${filt.by === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>` : ''}
    ${filt.acct ? `<button class="btn sm" data-acct="${filt.acct}">✕ ${esc(acctName(filt.acct))}</button>` : ''}</div>`;
  const q = C.norm(filt.q);
  let txs = [...S.tx].map(([id, t]) => ({ id, ...t })).filter(t =>
    (q ? (C.norm(t.payee) + ' ' + C.norm(t.memo) + ' ' + C.norm(catName(t.cat))).includes(q) : C.ymOf(t.date) === cur)
    && (!filt.cat || t.cat === filt.cat) && (!filt.by || t.by === filt.by) && (!filt.acct || t.acct === filt.acct || t.to === filt.acct));
  txs.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const total = txs.filter(t => !t.to).reduce((s, t) => s + t.amt, 0);
  h += `<div class="row small muted" style="margin:0 4px 4px"><span>${txs.length} opération${txs.length > 1 ? 's' : ''}${q ? '' : ' en ' + esc(monthName(cur))}</span><span class="spacer"></span><span class="num">Total ${dh(total)}</span></div>`;
  if (!txs.length) return h + `<div class="card empty">Rien ici. Touchez <b>＋</b> pour ajouter une dépense.</div>`;
  const lim = 150 + showAll * 300; let last = '';
  h += txs.slice(0, lim).map(t => {
    let s = '';
    if (t.date !== last) { s += (last ? '</div>' : '') + `<div class="day">${esc(dayName(t.date))}</div><div class="txl">`; last = t.date; }
    const sub = t.to ? `Virement ${esc(acctName(t.acct))} → ${esc(acctName(t.to))}` : `${esc(catName(t.cat))} · ${esc(acctName(t.acct))}${t.memo ? ' · ' + esc(t.memo) : ''}`;
    return s + `<button class="tx" data-tx="${t.id}">${avatar(t.by)}<div class="main"><div class="p">${esc(t.payee || (t.to ? 'Virement' : catName(t.cat)))} ${t.auto ? '<span class="tag">🔁 auto</span>' : ''} ${t.review ? '<span class="tag warn">à valider</span>' : ''} ${!t.cat && !t.to ? '<span class="tag warn">sans catégorie</span>' : ''}</div><div class="s">${sub}</div></div><div class="a num ${t.amt > 0 && !t.to ? 'in' : ''}">${t.to ? '⇄ ' + dh(t.amt) : (t.amt > 0 ? '+' : '') + dh(t.amt)}</div></button>`;
  }).join('') + '</div>';
  if (txs.length > lim) h += `<div style="text-align:center;margin-top:12px"><button class="btn" data-act="more">Afficher plus</button></div>`;
  return h;
}

/* ---------- Rapports ---------- */
function viewReports() {
  const r = C.compute(P(), cur);
  const spend = visibleCats().map(c => ({ c, v: r.cats.get(c.id).spent })).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
  const max = spend[0]?.v || 1;
  let h = `<div class="card"><div class="row"><h2>Où est parti l’argent en ${esc(monthName(cur))}</h2><span class="spacer"></span><b class="num">${dh(r.monthSpent)}</b></div><div style="margin-top:10px">`;
  h += spend.length ? spend.map(x => `<div class="hbar" title="${esc(x.c.name)} : ${dh(x.v)}"><span class="n">${esc(x.c.name)}</span><span class="track"><i style="width:${(x.v / max * 100).toFixed(1)}%"></i></span><span class="num small">${dh(x.v)}</span></div>`).join('') : '<div class="empty small">Aucune dépense ce mois-ci.</div>';
  h += `</div></div>`;
  h += `<div class="card" style="margin-top:14px"><h2>6 derniers mois</h2><p class="small muted" style="margin:4px 0 10px">Ce que vous avez prévu (assigné) face à ce que vous avez réellement dépensé.</p>
    <div class="legend"><span><i style="background:var(--series-1)"></i>Assigné</span><span><i style="background:var(--series-2)"></i>Dépensé</span></div><div class="chart" id="trend"></div></div>`;
  if (isAdmin() && MEMBERS.length > 1) {
    const by = new Map(); for (const [, t] of S.tx) if (!t.to && t.amt < 0 && t.cat !== 'income' && C.ymOf(t.date) === cur) by.set(t.by, (by.get(t.by) || 0) - t.amt);
    const arr = [...by].sort((a, b) => b[1] - a[1]), m2 = arr[0]?.[1] || 1;
    h += `<div class="card" style="margin-top:14px"><h2>Qui a payé quoi ce mois-ci</h2><div style="margin-top:10px">${arr.map(([u, v]) => `<div class="hbar"><span class="n row" style="gap:6px">${avatar(u)} ${esc(member(u).name)}</span><span class="track"><i style="width:${(v / m2 * 100).toFixed(1)}%"></i></span><span class="num small">${dh(v)}</span></div>`).join('') || '<div class="empty small">—</div>'}</div></div>`;
  }
  const debts = visibleCats().filter(c => r.cats.get(c.id).debt);
  if (debts.length) h += `<div class="card" style="margin-top:14px"><h2>Dettes</h2>${debts.map(c => { const d = r.cats.get(c.id).debt, p = c.debt.balance ? 1 - d.remaining / c.debt.balance : 0; return `<div style="margin-top:12px"><div class="row"><b>${esc(c.name)}</b><span class="spacer"></span><span class="num">reste <b>${dh(d.remaining)}</b></span></div><div class="gauge" style="margin:6px 0"><i style="width:${Math.round(p * 100)}%"></i></div><div class="small muted">${Math.round(p * 100)} % remboursé${d.end ? ` · fini vers <b>${esc(monthName(d.end))}</b> au rythme de ${dh(c.target.amt)}/mois` : ''}</div></div>`; }).join('')}</div>`;
  return h;
}
function mountCharts() {
  const el = $('#trend'); if (!el) return;
  const months = Array.from({ length: 6 }, (_, i) => C.addMonth(cur, i - 5));
  const data = months.map(m => { const r = C.compute(P(), m); return { m, a: r.monthAssigned, s: r.monthSpent }; });
  const W = Math.max(300, el.clientWidth || 640), H = 220, pl = 46, pb = 26, pt = 8, max = Math.max(1, ...data.flatMap(d => [d.a, d.s]));
  const raw = max / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => s >= raw), nice = Math.ceil(max / step) * step, nTicks = Math.round(nice / step);
  const kLabel = v => v === 0 ? '0' : v >= 100000 ? (v / 100000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + 'k' : fmt(v);
  const y = v => pt + (H - pt - pb) * (1 - v / nice), cw = (W - pl) / data.length, bw = Math.min(22, cw / 3.2);
  let g = '';
  for (let i = 0; i <= nTicks; i++) { const v = step * i; g += `<line class="gridl" x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${pl - 8}" y="${y(v) + 4}" text-anchor="end">${kLabel(v)}</text>`; }
  data.forEach((d, i) => {
    const cx = pl + cw * i + cw / 2, bar = (v, x, col) => { const top = y(v), hgt = Math.max(0, H - pb - top), r = Math.min(4, hgt); return `<path d="M${x},${H - pb} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${H - pb} Z" fill="${col}"/>`; };
    g += bar(d.a, cx - bw - 1, 'var(--series-1)') + bar(d.s, cx + 1, 'var(--series-2)');
    g += `<text x="${cx}" y="${H - 8}" text-anchor="middle" style="${d.m === cur ? 'font-weight:700;fill:var(--ink)' : ''}">${esc(shortMonth(d.m))}</text>`;
    g += `<rect x="${pl + cw * i}" y="0" width="${cw}" height="${H}" fill="transparent" data-i="${i}"/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Assigné et dépensé, 6 derniers mois">${g}</svg>`;
  const svg = el.querySelector('svg');
  svg.addEventListener('pointermove', e => {
    const i = e.target.dataset?.i; el.querySelector('.tip')?.remove(); if (i == null) return;
    const d = data[i], rect = svg.getBoundingClientRect(), tip = document.createElement('div');
    tip.className = 'tip'; tip.innerHTML = `<b style="text-transform:capitalize">${esc(monthName(d.m))}</b><br>Assigné ${dh(d.a)}<br>Dépensé ${dh(d.s)}`;
    tip.style.left = ((pl + cw * i + cw / 2) / W * rect.width) + 'px'; tip.style.top = (y(Math.max(d.a, d.s)) / H * rect.height) + 'px'; el.append(tip);
  });
  svg.addEventListener('pointerleave', () => el.querySelector('.tip')?.remove());
}

/* ---------- Voyages ---------- */
const tripList = () => [...S.trip].map(([id, t]) => ({ id, ...t })).sort((a, b) => b.start.localeCompare(a.start));
const tripExps = id => [...S.texp].map(([eid, e]) => ({ id: eid, ...e })).filter(e => e.trip === id);
const tm = (c, t) => `${fmt(c)} ${esc(t.cur || 'DH')}`;
const tmDh = (c, t) => (t.rate && t.cur !== 'DH' ? `≈ ${dh(Math.round(c * t.rate))}` : '');
const shortDay = iso => { const [y, m, d] = iso.split('-').map(Number); return new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d)); };
const tcat = k => C.TRIP_CATS.find(c => c[0] === k) || C.TRIP_CATS.at(-1);
const avatars = ids => `<span class="avs">${ids.map(id => avatar(id)).join('')}</span>`;
function tripStatusChip(t, r) {
  if (r.status === 'soon') return `<span class="pill info">Dans ${r.startsIn} j</span>`;
  if (r.status === 'done') return `<span class="pill zero">Terminé</span>`;
  return `<span class="pill good">● Jour ${r.dayIndex + 1}/${r.N}</span>`;
}
function tripCard(t) {
  const r = C.tripSummary(t, tripExps(t.id)), pct = t.budget ? Math.max(0, Math.min(1, r.left / t.budget)) : 0;
  return `<button class="env" data-trip="${t.id}">
    <div class="name">✈ ${esc(t.name)}<span class="spacer"></span>${tripStatusChip(t, r)}</div>
    <div class="meta"><span>${esc(shortDay(t.start))} → ${esc(shortDay(t.end))} · ${r.N} jour${r.N > 1 ? 's' : ''}</span><span>${avatars(t.members || [])}</span></div>
    <div class="left num">${fmt(r.left)} <small>${esc(t.cur)} ${r.left < 0 ? 'de trop' : 'restants'}</small></div>
    <div class="gauge ${r.left < 0 ? 'bad' : pct < .2 ? 'warn' : ''}"><i style="width:${Math.round(pct * 100)}%"></i></div>
    <div class="meta"><span>Dépensé ${tm(r.spent, t)} sur ${tm(t.budget, t)}</span>${r.status === 'live' && r.today ? `<span class="num">Aujourd’hui : ${tm(r.today.left, t)}</span>` : ''}</div>
  </button>`;
}
function liveTripCards() {
  const live = tripList().filter(t => C.tripSummary(t, []).status === 'live');
  return live.length ? `<div class="section-title"><h2>En voyage ✈</h2></div><div class="envs">${live.map(tripCard).join('')}</div>` : '';
}
function viewTrips() {
  const t = tripId && S.trip.get(tripId) ? { id: tripId, ...S.trip.get(tripId) } : null;
  if (!t) {
    tripId = null;
    const list = tripList();
    let h = `<div class="row" style="margin-bottom:6px"><div class="hello" style="font-size:1.35rem">Voyages ✈</div><span class="spacer"></span><button class="btn primary sm" data-edittrip="">＋ Nouveau voyage</button></div>
      <p class="muted" style="margin:0 0 14px">Un budget à part pour chaque voyage : l’argent prévu, ce qui est dépensé, et combien il reste par jour. Partagez-le pour le suivre à deux.</p>`;
    h += list.length ? `<div class="envs">${list.map(tripCard).join('')}</div>` : `<div class="card empty">Pas encore de voyage. Touchez <b>＋ Nouveau voyage</b> : un nom, les dates et l’argent prévu.</div>`;
    return h;
  }
  const exps = tripExps(t.id), r = C.tripSummary(t, exps);
  let h = `<div class="row" style="margin-bottom:8px"><button class="link" data-trip="">← Voyages</button><span class="spacer"></span><button class="btn sm" data-edittrip="${t.id}">Modifier</button></div>
    <div class="row wrap"><div class="hello" style="font-size:1.45rem">✈ ${esc(t.name)}</div>${tripStatusChip(t, r)}</div>
    <div class="row small muted" style="margin:4px 0 14px">${esc(shortDay(t.start))} → ${esc(shortDay(t.end))} · ${r.N} jour${r.N > 1 ? 's' : ''} · ${(t.members || []).length > 1 ? 'partagé avec ' : 'privé · '}${avatars(t.members || [])}</div>`;
  // hero
  if (r.status === 'live' && r.today) {
    const d = r.today, pct = d.allowance > 0 ? Math.max(0, Math.min(1, d.left / d.allowance)) : 0;
    h += `<div class="card"><div class="small muted">Aujourd’hui · jour ${r.dayIndex + 1} sur ${r.N}</div>
      <div class="trip-big num" style="${d.left < 0 ? 'color:var(--bad)' : ''}">${tm(Math.abs(d.left), t)}</div>
      <div class="small muted" style="margin:-2px 0 8px;font-weight:600">${d.left < 0 ? 'de trop aujourd’hui' : 'à dépenser aujourd’hui'}</div>
      <div class="gauge ${d.left < 0 ? 'bad' : pct < .2 ? 'warn' : ''}"><i style="width:${Math.round(pct * 100)}%"></i></div>
      <div class="meta" style="display:flex;justify-content:space-between;margin-top:8px;font-size:.85rem;color:var(--ink-2)"><span>Dépensé ${tm(d.spent, t)} sur ${tm(d.allowance, t)}</span><span>${tmDh(d.left, t)}</span></div>
      ${r.tomorrow != null ? `<div class="kv" style="margin-top:8px"><span>Demain, vous aurez</span><b class="num">${tm(r.tomorrow, t)} / jour</b></div>` : `<div class="kv" style="margin-top:8px"><span>Dernier jour du voyage</span><b class="num">${tm(r.left, t)} au total</b></div>`}</div>`;
  } else if (r.status === 'soon') {
    h += `<div class="rta pos"><div><div class="lbl">Départ dans ${r.startsIn} jour${r.startsIn > 1 ? 's' : ''}</div><div class="big num">${tm(r.perDayPlanned, t)} / jour</div>
      <div class="sub">${tm(r.pool, t)} à dépenser sur ${r.N} jours${r.spread ? `, après ${tm(r.spread, t)} déjà payés (hôtel, billets…)` : ''}.</div></div></div>`;
  } else {
    h += `<div class="rta ${r.left >= 0 ? 'zero' : 'neg'}"><div><div class="lbl">Bilan du voyage</div><div class="big num">${tm(r.spent, t)}</div>
      <div class="sub">${r.left >= 0 ? `Il reste ${tm(r.left, t)} sur ${tm(t.budget, t)} 🎉` : `Dépassé de ${tm(-r.left, t)} sur ${tm(t.budget, t)}`} · ${tm(r.avgPerDay, t)} / jour en moyenne</div></div></div>`;
  }
  h += `<div class="tiles" style="margin-top:12px">
    <div class="tile"><div class="k">Prévu</div><div class="v num">${tm(t.budget, t)}</div><div class="tiny faint">${tmDh(t.budget, t)}</div></div>
    <div class="tile"><div class="k">Dépensé</div><div class="v num">${tm(r.spent, t)}</div><div class="tiny faint">${tmDh(r.spent, t)}</div></div>
    <div class="tile"><div class="k">Reste</div><div class="v num" style="${r.left < 0 ? 'color:var(--bad)' : ''}">${tm(r.left, t)}</div><div class="tiny faint">${tmDh(r.left, t)}</div></div></div>`;
  const row = e => `<button class="tx" data-texp="${e.id}">${avatar(e.by)}<div class="main"><div class="p">${tcat(e.cat)[2]} ${esc(e.note || tcat(e.cat)[1])}</div><div class="s">${esc(tcat(e.cat)[1])} · ${esc(member(e.by).name)}${e.whole ? ' · réparti sur le voyage' : ''}</div></div><div class="a num">${tm(e.amt, t)}</div></button>`;
  const spreadList = exps.filter(e => e.whole || e.date < t.start || e.date > t.end).sort((a, b) => b.amt - a.amt);
  if (spreadList.length) h += `<div class="section-title"><h2>Pour tout le voyage</h2></div><p class="small faint" style="margin:-6px 0 8px">Hôtel, billets… retirés avant de calculer le budget par jour.</p><div class="txl">${spreadList.map(row).join('')}</div>`;
  // day by day
  h += `<div class="section-title"><h2>Jour par jour</h2></div><p class="small faint" style="margin:-6px 0 4px">Le budget du jour s’ajuste : un jour économe donne plus aux jours suivants.</p>`;
  const order = r.status === 'live' ? [...r.days.slice(0, r.dayIndex + 1).reverse(), ...r.days.slice(r.dayIndex + 1)] : r.days;
  h += order.map(d => {
    const future = r.status === 'soon' || (r.status === 'live' && d.i > r.dayIndex), isToday = r.status === 'live' && d.i === r.dayIndex;
    const pill = future ? `<span class="pill zero num">${tm(d.allowance, t)}</span>` : d.left < 0 ? `<span class="pill bad num">−${tm(-d.left, t)}</span>` : `<span class="pill good num">+${tm(d.left, t)}</span>`;
    return `<div class="tday"><div><b>${isToday ? 'Aujourd’hui' : 'Jour ' + (d.i + 1)}</b> <span class="faint">· ${esc(shortDay(d.date))}</span>
      <div class="tiny faint num">${future ? 'budget prévu' : `dépensé ${tm(d.spent, t)} sur ${tm(d.allowance, t)}`}</div></div><span class="spacer"></span>${pill}</div>
      ${d.list.length ? `<div class="txl">${d.list.map(row).join('')}</div>` : ''}`;
  }).join('');
  // summary
  if (r.spent) {
    const maxC = r.byCat[0]?.[1] || 1, maxW = r.byWho[0]?.[1] || 1;
    h += `<div class="card" style="margin-top:16px"><h2>${r.status === 'done' ? 'Bilan' : 'Résumé jusqu’ici'}</h2>
      ${r.status !== 'soon' ? `<div class="kv"><span>Moyenne par jour</span><b class="num">${tm(r.avgPerDay, t)}</b></div>` : ''}
      ${r.maxDay && r.maxDay.spent ? `<div class="kv"><span>Jour le plus cher</span><b class="num">${esc(shortDay(r.maxDay.date))} · ${tm(r.maxDay.spent, t)}</b></div>` : ''}
      <div style="margin-top:10px">${r.byCat.map(([k, v]) => `<div class="hbar"><span class="n">${tcat(k)[2]} ${esc(tcat(k)[1])}</span><span class="track"><i style="width:${(v / maxC * 100).toFixed(1)}%"></i></span><span class="num small">${tm(v, t)}</span></div>`).join('')}</div>
      ${r.byWho.length > 1 ? `<h2 style="margin-top:14px">Qui a payé</h2><div style="margin-top:6px">${r.byWho.map(([u, v]) => `<div class="hbar"><span class="n row" style="gap:6px">${avatar(u)} ${esc(member(u).name)}</span><span class="track"><i style="width:${(v / maxW * 100).toFixed(1)}%"></i></span><span class="num small">${tm(v, t)}</span></div>`).join('')}</div>` : ''}</div>`;
  }
  return h;
}
function tripSheet(id) {
  const t = id ? S.trip.get(id) : { name: '', start: C.todayISO(), end: C.addDays(C.todayISO(), 6), budget: 0, cur: 'DH', rate: null, members: [ME.id] };
  const others = MEMBERS.filter(m => m.id !== ME.id);
  const CURS = ['DH', 'EUR', 'USD', 'GBP', 'TRY', 'AED', 'SAR', 'CHF', 'CAD', 'EGP', 'TND', 'JPY'];
  sheet(id ? 'Modifier le voyage' : 'Nouveau voyage', `<form id="tf">
    <label class="f">Nom du voyage<input class="field" name="name" value="${esc(t.name)}" placeholder="Istanbul, été 2027…" required ${id ? '' : 'autofocus'}></label>
    <div class="grid2" style="margin-top:10px"><label class="f">Départ<input class="field" type="date" name="start" value="${t.start}" required></label>
      <label class="f">Retour<input class="field" type="date" name="end" value="${t.end}" required></label></div>
    <div class="grid2" style="margin-top:10px"><label class="f">Argent prévu<input class="field num" name="budget" inputmode="decimal" value="${t.budget ? fmt(t.budget) : ''}" placeholder="espèces + carte" required></label>
      <label class="f">Monnaie<select class="field" name="cur">${CURS.map(c => `<option ${c === t.cur ? 'selected' : ''}>${c}</option>`).join('')}</select></label></div>
    <label class="f ${t.cur === 'DH' ? 'hide' : ''}" style="margin-top:10px" id="ratewrap"><span id="ratelbl">1 ${esc(t.cur)} = combien de DH ?</span><input class="field num" name="rate" inputmode="decimal" value="${t.rate ? String(t.rate).replace('.', ',') : ''}" placeholder="ex. 10,8 (optionnel)"></label>
    <p class="small muted" id="perday"></p>
    ${others.length ? `<h2 style="margin:12px 0 4px">Partager avec</h2>${others.map(m => `<div class="setting">${avatar(m.id, '')}<div class="t"><b>${esc(m.name)}</b><span>voit le voyage et ajoute ses dépenses</span></div><label class="toggle"><input type="checkbox" name="m_${m.id}" ${(t.members || []).includes(m.id) || !id ? 'checked' : ''}><span></span></label></div>`).join('')}` : ''}
    <div class="err" id="terr"></div>
    <div class="foot">${id ? '<button type="button" class="btn danger" id="tdel">Supprimer</button>' : ''}<button class="btn primary">${id ? 'Enregistrer' : 'Créer le voyage'}</button></div></form>`, s => {
    const f = s.querySelector('#tf');
    const upd = () => {
      s.querySelector('#ratewrap').classList.toggle('hide', f.cur.value === 'DH'); s.querySelector('#ratelbl').textContent = `1 ${f.cur.value} = combien de DH ?`;
      const n = f.start.value && f.end.value ? C.daysBetween(f.start.value, f.end.value) + 1 : 0, b = evalAmt(f.budget.value);
      s.querySelector('#perday').textContent = n > 0 && b > 0 ? `${n} jour${n > 1 ? 's' : ''} → ${fmt(Math.floor(b / n))} ${f.cur.value} par jour` : '';
    };
    f.addEventListener('input', upd); f.addEventListener('change', upd); upd();
    f.onsubmit = e => {
      e.preventDefault();
      const budget = evalAmt(f.budget.value), rate = Number(String(f.rate.value).replace(',', '.'));
      if (!(budget >= 0) || Number.isNaN(budget)) return s.querySelector('#terr').textContent = 'Montant invalide.';
      if (f.end.value < f.start.value) return s.querySelector('#terr').textContent = 'Le retour est avant le départ.';
      const members = [ME.id, ...others.filter(m => f['m_' + m.id]?.checked).map(m => m.id)];
      if (id && !(t.members || []).includes(ME.id)) members.shift();
      const nid = id || 'trip' + C.uid();
      push([{ k: 'trip', id: nid, d: { ...t, name: f.name.value.trim(), start: f.start.value, end: f.end.value, budget, cur: f.cur.value, rate: f.cur.value !== 'DH' && rate > 0 ? rate : null, members, by: t.by || ME.id } }]);
      closeSheet(); tab = 'trips'; tripId = nid; render(); toast(id ? 'Voyage enregistré' : 'Bon voyage ✈');
    };
    s.querySelector('#tdel')?.addEventListener('click', () => {
      if (!confirm('Supprimer ce voyage et toutes ses dépenses ? (pour vous deux)')) return;
      push([...tripExps(id).map(e => ({ k: 'texp', id: e.id, d: null })), { k: 'trip', id, d: null }]); closeSheet(); tripId = null; render();
    });
  });
}
function texpSheet(id) {
  const e = id ? S.texp.get(id) : null, t = S.trip.get(e?.trip || tripId); if (!t) return;
  const tid = e?.trip || tripId, r = C.tripSummary(t, []);
  const date = e?.date || (r.status === 'live' ? C.todayISO() : r.status === 'soon' ? C.todayISO() : t.end);
  let cat = e?.cat || 'repas';
  sheet(id ? 'Modifier la dépense' : `Dépense · ${esc(t.name)}`, `<form id="ef">
    <div class="amount-wrap"><input class="amount-in num" name="amt" inputmode="decimal" placeholder="0" value="${e ? fmt(e.amt).replace(/ /g, '') : ''}" ${e ? '' : 'autofocus'} required><span>${esc(t.cur)}</span></div>
    <div class="catchips">${C.TRIP_CATS.map(([k, l, i]) => `<button type="button" class="chip" data-tc="${k}">${i} ${l}</button>`).join('')}</div>
    <label class="f">Note<input class="field" name="note" value="${esc(e?.note || '')}" placeholder="Restaurant, taxi, musée…"></label>
    <div class="grid2" style="margin-top:10px"><label class="f">Date<input class="field" type="date" name="date" value="${date}" required></label>
      <label class="f">Qui a payé ?<select class="field" name="by">${(t.members || [ME.id]).map(u => `<option value="${u}" ${(e?.by || ME.id) === u ? 'selected' : ''}>${esc(member(u).name)}</option>`).join('')}</select></label></div>
    <div class="setting"><div class="t"><b>Réparti sur tout le voyage</b><span>Hôtel, billets d’avion, location de voiture : ne compte pas sur un seul jour.</span></div><label class="toggle"><input type="checkbox" name="whole" ${e?.whole ? 'checked' : ''}><span></span></label></div>
    <div class="err" id="eerr"></div>
    <div class="foot">${id ? '<button type="button" class="btn danger" id="edel">Supprimer</button>' : ''}<button class="btn primary">${id ? 'Enregistrer' : 'Ajouter'}</button></div></form>`, s => {
    const f = s.querySelector('#ef');
    const mark = () => s.querySelectorAll('[data-tc]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tc === cat));
    s.querySelectorAll('[data-tc]').forEach(b => b.onclick = () => { cat = b.dataset.tc; if (cat === 'logement' && !e) f.whole.checked = true; mark(); });
    mark();
    f.onsubmit = ev => {
      ev.preventDefault();
      const amt = Math.abs(evalAmt(f.amt.value)); if (!amt) return s.querySelector('#eerr').textContent = 'Indiquez un montant.';
      const d = { trip: tid, date: f.date.value, amt, cat, note: f.note.value.trim(), by: f.by.value, ...(f.whole.checked ? { whole: 1 } : {}) };
      push([{ k: 'texp', id: id || 'te' + C.uid(), d }]); closeSheet();
      const x = C.tripSummary(t, tripExps(tid));
      toast(x.status === 'live' && x.today ? `Aujourd’hui : ${x.today.left < 0 ? 'dépassé de ' + fmt(-x.today.left) : 'il reste ' + fmt(x.today.left)} ${t.cur}` : `Reste ${fmt(x.left)} ${t.cur} sur le voyage`);
    };
    s.querySelector('#edel')?.addEventListener('click', () => { if (!confirm('Supprimer cette dépense ?')) return; push([{ k: 'texp', id, d: null }]); closeSheet(); });
  });
}

/* ---------- Réglages ---------- */
function viewSettings() {
  let h = `<div class="card"><h2>Mon profil</h2>
    <div class="setting"><span class="avatar" style="background:${esc(ME.color)}">${esc(ME.name[0])}</span><div class="t"><b>${esc(ME.name)}</b><span>@${esc(ME.username)} · ${isAdmin() ? 'administrateur' : 'membre'}</span></div><button class="btn sm" data-act="profile">Modifier</button></div>
    <div class="setting"><div class="t"><b>Mot de passe</b><span>Changer le mot de passe déconnecte vos autres appareils.</span></div><button class="btn sm" data-act="password">Changer</button></div>
    <div class="setting"><div class="t"><b>Installer sur le téléphone</b><span>Safari : Partager → « Sur l’écran d’accueil ». Chrome : menu → « Installer l’application ».</span></div></div>
    <div class="setting"><div class="t"><b>Se déconnecter</b></div><button class="btn sm" data-act="logout">Déconnexion</button></div></div>`;
  if (isAdmin()) h += `<div class="card" style="margin-top:14px"><div class="row"><h2>Famille</h2><span class="spacer"></span><button class="btn sm primary" data-act="invite">＋ Inviter</button></div>
    ${MEMBERS.map(m => `<div class="setting">${avatar(m.id, '')}<div class="t"><b>${esc(m.name)}</b><span>@${esc(m.username)} · ${m.role === 'admin' ? 'administrateur — voit et modifie tout' : 'membre — son propre budget (privé) + les enveloppes partagées'}</span></div>
    ${m.id !== ME.id ? `<button class="btn sm" data-role="${m.id}">${m.role === 'admin' ? 'Passer membre' : 'Passer admin'}</button><button class="btn sm danger" data-rmmember="${m.id}">Retirer</button>` : ''}</div>`).join('')}
    <p class="small muted">Une enveloppe est visible par les membres quand l’option <b>« Partager avec la famille »</b> est activée dans la catégorie (onglet Budget → touchez son nom).</p></div>`;
  h += `<div class="card" style="margin-top:14px"><div class="row"><h2>${isAdmin() ? 'Catégories' : 'Mes catégories'}</h2><span class="spacer"></span><button class="btn sm" data-act="newgroup">＋ Groupe</button></div>
    ${isAdmin() ? '' : '<p class="small muted" style="margin:6px 0 0">Renommez, ajoutez ou supprimez librement : ce budget n’est visible que par vous.</p>'}
    ${C.sorted(P().group).map((g, gi, ga) => `<div style="margin-top:12px"><div class="row"><b style="flex:1">${esc(g.name)}</b>
      <button class="btn sm" data-gmove="${g.id}:-1" ${gi === 0 ? 'disabled' : ''} aria-label="Monter">↑</button><button class="btn sm" data-gmove="${g.id}:1" ${gi === ga.length - 1 ? 'disabled' : ''} aria-label="Descendre">↓</button>
      <button class="btn sm" data-group="${g.id}">Renommer</button><button class="btn sm" data-newcatin="${g.id}">＋</button></div>
      ${C.sorted(P().cat).filter(c => c.group === g.id).map((c, ci, ca) => `<div class="setting" style="padding:7px 0 7px 12px"><div class="t"><b style="font-weight:500">${esc(c.name)} ${c.hidden ? '<span class="tag">masquée</span>' : ''} ${c.shared ? '<span class="tag">👥</span>' : ''}</b></div>
        <button class="btn sm" data-cmove="${c.id}:-1" ${ci === 0 ? 'disabled' : ''}>↑</button><button class="btn sm" data-cmove="${c.id}:1" ${ci === ca.length - 1 ? 'disabled' : ''}>↓</button><button class="btn sm" data-cat="${c.id}">Modifier</button></div>`).join('')}</div>`).join('')}</div>`;
  h += `<div class="card" style="margin-top:14px"><h2>Automatisations</h2>
    <div class="setting"><div class="t"><b>🔁 Prélèvements automatiques</b><span>Activez-les dans chaque catégorie : l’opération est créée toute seule le jour prévu.</span></div></div>
    <div class="setting"><div class="t"><b>⚡ Remplir les objectifs</b><span>Un bouton sur l’accueil finance toutes les catégories dans l’ordre, jusqu’à 0 DH à assigner.</span></div></div>
    <div class="setting"><div class="t"><b>🧠 Mémoire des bénéficiaires</b><span>« Marjane » → Courses : la catégorie est proposée toute seule.</span></div></div>
    ${isAdmin() ? `<div class="setting"><div class="t"><b>📱 Raccourcis iPhone, SMS de la banque, tableau du frigo</b><span>Créez une clé d’accès pour ajouter des dépenses sans ouvrir l’app, ou afficher les enveloppes sur le frigo.</span></div><button class="btn sm primary" data-act="newtoken">＋ Clé</button></div>
    <div id="tokenList" class="small muted">${DEMO ? 'Les clés ne fonctionnent pas en démo.' : 'Chargement…'}</div>` : `<div class="setting"><div class="t"><b>📱 Raccourci iPhone / SMS de la banque</b><span>L’administrateur peut créer une clé à votre nom (Réglages → Automatisations) : vos dépenses arrivent alors toutes seules dans votre budget.</span></div></div>`}</div>`;
  h += `<div class="card" style="margin-top:14px"><h2>Données</h2>
    ${DEMO ? '<p class="small muted">Export JSON / CSV et import de sauvegarde : disponibles dans la vraie app.</p>' : `<div class="setting"><div class="t"><b>Exporter</b><span>Sauvegarde complète (JSON) ou opérations (CSV pour Excel).</span></div><button class="btn sm" data-act="export">JSON</button><button class="btn sm" data-act="csv">CSV</button></div>
    ${isAdmin() ? '' : '<!--'}<div class="setting"><div class="t"><b>Importer une sauvegarde</b><span>Remplace toutes les données du budget.</span></div><label class="btn sm">Choisir…<input type="file" id="importFile" accept=".json,application/json" hidden></label></div>${isAdmin() ? '' : '-->'}`}
    ${DEMO ? `<div class="setting"><div class="t"><b>Réinitialiser la démo</b></div><button class="btn sm danger" data-act="resetdemo">Réinitialiser</button></div>` : ''}</div>`;
  if (!DEMO && isAdmin()) setTimeout(loadTokens, 0);
  return h;
}
async function loadTokens() {
  const el = $('#tokenList'); if (!el) return;
  try {
    const { tokens } = await B.tokens();
    el.innerHTML = tokens.length ? tokens.map(t => `<div class="setting"><div class="t"><b>${esc(t.name)}</b><span>${t.scope === 'board' ? 'Lecture (tableau)' : 'Ajout rapide'} · ${esc(t.user)} · ${t.last_used ? 'utilisée le ' + new Date(t.last_used).toLocaleDateString('fr-FR') : 'jamais utilisée'}</span></div><button class="btn sm danger" data-rmtoken="${t.id}">Révoquer</button></div>`).join('') : 'Aucune clé pour l’instant.';
  } catch (e) { el.textContent = e.message; }
}

/* ---------- sheets ---------- */
function sheet(title, body, onMount) {
  closeSheet();
  const bg = document.createElement('div'); bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="grab"></div><h3>${title}<button class="x" data-close aria-label="Fermer">✕</button></h3>${body}</div>`;
  bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) closeSheet(); });
  $('#sheets').append(bg);
  const s = bg.querySelector('.sheet'); onMount?.(s);
  setTimeout(() => s.querySelector('[autofocus]')?.focus(), 60);
  return s;
}
function closeSheet() { const had = $('#sheets').firstChild; $('#sheets').innerHTML = ''; if (had && dirty) { dirty = false; render(); } }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

function txSheet(id, preset = {}) {
  const t = id ? S.tx.get(id) : null;
  let type = t ? (t.to ? 'transfer' : t.amt > 0 ? 'in' : 'out') : preset.type || 'out';
  const canEdit = !t || isAdmin() || t.by === ME.id || t.owner === ME.id || S.cat.get(t.cat)?.shared;
  const recent = (() => { const n = new Map(); for (const [, x] of S.tx) if (x.cat && S.cat.has(x.cat) && !S.cat.get(x.cat).hidden) n.set(x.cat, (n.get(x.cat) || 0) + 1); return [...n].sort((a, b) => b[1] - a[1]).map(([c]) => c); })();
  const famShared = SCOPE() ? visibleCats(F()).filter(c => c.shared).map(c => c.id) : [];
  const quick = [...new Set([...famShared, ...recent.slice(0, 6)])].slice(0, 8);
  const defaultAcct = defaultAcctFor;
  let acctScope = t ? C.ownerOf(t) : type === 'out' ? scopeOfCat(preset.cat) : SCOPE();
  const payees = [...new Set([...S.tx.values()].map(x => x.payee).filter(Boolean))].slice(-200);
  let catTouched = !!(t || preset.cat);
  const s = sheet(t ? 'Modifier l’opération' : preset.cat ? `Dépense · ${esc(catName(preset.cat))}` : 'Nouvelle opération', `
    <form id="txf">
      <div class="seg" id="ttype"><button type="button" data-t="out">Dépense</button><button type="button" data-t="in">Revenu</button><button type="button" data-t="transfer">Virement</button></div>
      <div class="amount-wrap"><input class="amount-in num" name="amt" inputmode="decimal" placeholder="0" autocomplete="off" value="${t ? fmt(Math.abs(t.amt)).replace(/ /g, '') : ''}" ${t ? '' : 'autofocus'} required><span>DH</span></div>
      <div id="catwrap"><div class="catchips">${quick.map(c => `<button type="button" class="chip" data-qc="${c}">${esc(catName(c))}</button>`).join('')}</div>
      <label class="f">Catégorie<select class="field" name="cat">${catOptions(t?.cat ?? preset.cat ?? '', { none: true })}</select></label></div>
      <label class="f" style="margin-top:10px" id="payeewrap">Où / à qui ?<input class="field" name="payee" list="payees" placeholder="Marjane, Afriquia…" value="${esc(t?.payee || '')}" autocomplete="off"></label>
      <datalist id="payees">${payees.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
      <div class="grid2" style="margin-top:10px">
        <label class="f">Date<input class="field" type="date" name="date" value="${t?.date || C.todayISO()}" required></label>
        <label class="f"><span id="acctLbl">Compte</span><select class="field" name="acct">${acctOptions(t?.acct || defaultAcct(acctScope), acctScope)}</select></label>
      </div>
      <label class="f hide" style="margin-top:10px" id="towrap">Vers le compte<select class="field" name="to">${acctOptions(t?.to || '', SCOPE())}</select></label>
      <div class="grid2" style="margin-top:10px">
        <label class="f">Note<input class="field" name="memo" value="${esc(t?.memo || '')}" placeholder="optionnel"></label>
        ${isAdmin() && MEMBERS.length > 1 ? `<label class="f">Qui ?<select class="field" name="by">${MEMBERS.map(m => `<option value="${m.id}" ${(t?.by || ME.id) === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>` : ''}
      </div>
      <div class="err" id="txerr"></div>
      <div class="foot">${t && canEdit ? `<button type="button" class="btn danger" id="txdel">Supprimer</button>` : ''}<button class="btn primary" type="submit" ${canEdit ? '' : 'disabled'}>${t ? 'Enregistrer' : 'Ajouter'}</button></div>
    </form>`, s => {
    const f = s.querySelector('#txf');
    const syncAccounts = () => { // a family envelope is paid from a family account, a private category from your own
      const sc = type === 'out' ? scopeOfCat(f.cat.value) : SCOPE();
      if (sc === acctScope) return;
      acctScope = sc; f.acct.innerHTML = acctOptions(defaultAcct(sc), sc);
    };
    const setType = v => {
      type = v; s.querySelectorAll('#ttype button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === v));
      s.querySelector('#catwrap').classList.toggle('hide', v !== 'out');
      s.querySelector('#towrap').classList.toggle('hide', v !== 'transfer');
      s.querySelector('#acctLbl').textContent = v === 'transfer' ? 'Depuis le compte' : 'Compte';
      f.payee.placeholder = v === 'in' ? 'Salaire, remboursement…' : 'Marjane, Afriquia…';
      syncAccounts();
    };
    setType(type);
    s.querySelectorAll('#ttype button').forEach(b => b.onclick = () => setType(b.dataset.t));
    const markChips = () => s.querySelectorAll('[data-qc]').forEach(b => b.setAttribute('aria-pressed', b.dataset.qc === f.cat.value));
    markChips();
    s.querySelectorAll('[data-qc]').forEach(b => b.onclick = () => { f.cat.value = b.dataset.qc; catTouched = true; markChips(); syncAccounts(); });
    f.cat.onchange = () => { catTouched = true; markChips(); syncAccounts(); };
    f.payee.addEventListener('change', () => { if (catTouched || type !== 'out') return; const g = C.guessCategory(S, f.payee.value); if (g && [...f.cat.options].some(o => o.value === g)) { f.cat.value = g; markChips(); syncAccounts(); } });
    s.querySelector('#txdel')?.addEventListener('click', () => { if (!confirm('Supprimer cette opération ?')) return; push([{ k: 'tx', id, d: null }]); closeSheet(); toast('Opération supprimée'); });
    f.onsubmit = e => {
      e.preventDefault();
      const v = Math.abs(evalAmt(f.amt.value));
      if (!v) return s.querySelector('#txerr').textContent = 'Indiquez un montant.';
      if (type === 'transfer' && f.to.value === f.acct.value) return s.querySelector('#txerr').textContent = 'Choisissez deux comptes différents.';
      const d = { date: f.date.value, acct: f.acct.value, payee: f.payee.value.trim(), memo: f.memo.value.trim(), by: f.by?.value || t?.by || ME.id };
      if (type === 'out') Object.assign(d, { amt: -v, cat: f.cat.value || null });
      if (type === 'in') Object.assign(d, { amt: v, cat: 'income' });
      if (type === 'transfer') Object.assign(d, { amt: v, cat: null, to: f.to.value });
      if (t?.auto) d.auto = 1;
      const scope = type === 'out' ? scopeOfCat(d.cat) : SCOPE();
      push(saveTxOps(id, t, withOwner(d, scope)));
      closeSheet();
      if (type === 'out' && d.cat) { const x = C.compute(scope || !SCOPE() ? P() : F(), C.ymOf(d.date)).cats.get(d.cat); if (x) toast(`${catName(d.cat)} : il reste ${dh(x.available)}`); }
      else toast(t ? 'Enregistré' : 'Ajouté');
    };
  });
}

function catSheet(id, groupId) {
  const c = id ? S.cat.get(id) : withOwner({ name: '', group: groupId || C.sorted(P().group)[0]?.id, target: { type: 'monthly', amt: 0 }, shared: false });
  const familyCat = !C.ownerOf(c); // only the family budget has envelopes to share
  const x = id ? C.compute(P(), cur).cats.get(id) : null;
  const t = c.target || { type: 'none', amt: 0 }, a = c.auto || null, others = MEMBERS.filter(m => m.id !== ME.id && m.role !== 'admin');
  const ttype = t.amt || t.type === 'refill' ? t.type : 'none';
  sheet(id ? esc(c.name) : 'Nouvelle catégorie', `
    ${x ? `<div class="card" style="padding:10px 14px;margin-bottom:14px;box-shadow:none">
      <div class="kv"><span>Report des mois précédents</span><b class="num">${dh(x.carry)}</b></div>
      <div class="kv"><span>Assigné en ${esc(monthName(cur))}</span><b class="num">${dh(x.assigned)}</b></div>
      <div class="kv"><span>Dépensé</span><b class="num">${dh(x.spent)}</b></div>
      <div class="kv"><span>Disponible</span>${availPill(x)}</div>
      ${x.debt ? `<div class="kv"><span>Reste à rembourser</span><b class="num">${dh(x.debt.remaining)}${x.debt.end ? ' · fin ' + esc(monthName(x.debt.end)) : ''}</b></div>` : ''}</div>` : ''}
    <form id="cf">
      <div class="grid2"><label class="f">Nom<input class="field" name="name" value="${esc(c.name)}" required ${id ? '' : 'autofocus'}></label>
      <label class="f">Groupe<select class="field" name="group">${C.sorted(P().group).map(g => `<option value="${g.id}" ${g.id === c.group ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label></div>
${familyCat ? `<div class="setting"><div class="t"><b>👥 Partager avec la famille</b><span>${others.length ? esc(others.map(m => m.name).join(', ')) + ' verra ce qu’il reste et pourra y ajouter ses dépenses.' : 'Visible par les membres que vous inviterez.'}</span></div><label class="toggle"><input type="checkbox" name="shared" ${c.shared ? 'checked' : ''}><span></span></label></div>` : ''}
      <h2 style="margin:14px 0 8px">Objectif</h2>
      <div class="seg" id="tt"><button type="button" data-v="none">Aucun</button><button type="button" data-v="monthly">Chaque mois</button><button type="button" data-v="refill">Remplir à</button><button type="button" data-v="date">Pour une date</button></div>
      <p class="small muted" id="tthelp" style="margin:8px 2px"></p>
      <div class="grid2" id="tfields"><label class="f">Montant<input class="field num" name="tamt" inputmode="decimal" value="${t.amt ? fmt(t.amt) : ''}" placeholder="0"></label>
        <label class="f" id="tbywrap">Avant<input class="field" type="month" name="tby" value="${t.by || C.addMonth(cur, 6)}"></label></div>
      <div class="setting"><div class="t"><b>💳 C’est un crédit / une dette</b><span>Suivez le reste à payer et la date de fin.</span></div><label class="toggle"><input type="checkbox" name="isdebt" ${c.debt ? 'checked' : ''}><span></span></label></div>
      <label class="f ${c.debt ? '' : 'hide'}" id="debtwrap">Reste à payer aujourd’hui<input class="field num" name="debt" inputmode="decimal" value="${c.debt ? fmt(x?.debt?.remaining ?? c.debt.balance) : ''}" placeholder="ex. 9 600"></label>
      <div class="setting"><div class="t"><b>🔁 Prélèvement automatique</b><span>L’opération est créée toute seule chaque mois.</span></div><label class="toggle"><input type="checkbox" name="isauto" ${a ? 'checked' : ''}><span></span></label></div>
      <div id="autowrap" class="${a ? '' : 'hide'}">
        <div class="grid2"><label class="f">Le jour<input class="field" type="number" min="1" max="31" name="aday" value="${a?.day || 1}"></label>
        <label class="f">Montant<input class="field num" name="aamt" inputmode="decimal" value="${a?.amt ? fmt(a.amt) : ''}" placeholder="= objectif"></label></div>
        <div class="grid2" style="margin-top:10px"><label class="f">Compte<select class="field" name="aacct">${acctOptions(a?.acct || C.firstAccount(P()))}</select></label>
        <label class="f">Libellé<input class="field" name="apayee" value="${esc(a?.payee || '')}" placeholder="${esc(c.name || 'ex. Maroc Telecom')}"></label></div>
      </div>
      <div class="err" id="cerr"></div>
      <div class="foot">${id ? `<button type="button" class="btn" id="chide">${c.hidden ? 'Réafficher' : 'Masquer'}</button>` : ''}<button class="btn primary" type="submit">Enregistrer</button></div>
      ${id ? `<div class="foot" style="margin-top:8px"><button type="button" class="btn" id="cmove">⇄ Déplacer de l’argent</button><button type="button" class="btn danger" id="cdel">Supprimer</button></div>` : ''}
    </form>`, s => {
    const f = s.querySelector('#cf'); let tv = ttype;
    const help = { none: 'Pas d’objectif : assignez à la main.', monthly: 'Mettre de côté ce montant chaque mois (factures, abonnements, crédits).', refill: 'Avoir ce montant disponible chaque mois : on complète ce qui reste (courses, gasoil).', date: 'Atteindre ce montant avant la date (Aïd, vacances, rentrée) : le montant mensuel est calculé pour vous.' };
    const setT = v => { tv = v; s.querySelectorAll('#tt button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v)); s.querySelector('#tthelp').textContent = help[v]; s.querySelector('#tfields').classList.toggle('hide', v === 'none'); s.querySelector('#tbywrap').classList.toggle('hide', v !== 'date'); };
    setT(tv); s.querySelectorAll('#tt button').forEach(b => b.onclick = () => setT(b.dataset.v));
    f.isdebt.onchange = () => s.querySelector('#debtwrap').classList.toggle('hide', !f.isdebt.checked);
    f.isauto.onchange = () => s.querySelector('#autowrap').classList.toggle('hide', !f.isauto.checked);
    f.onsubmit = e => {
      e.preventDefault();
      const tamt = evalAmt(f.tamt.value), aamt = evalAmt(f.aamt.value), debt = evalAmt(f.debt.value);
      if ([tamt, aamt, debt].some(Number.isNaN)) return s.querySelector('#cerr').textContent = 'Montant invalide.';
      const cid = id || 'c' + C.uid();
      const d = { ...c, name: f.name.value.trim(), group: f.group.value, shared: familyCat && !!f.shared?.checked };
      d.target = tv === 'none' ? { type: 'monthly', amt: 0 } : { type: tv, amt: Math.abs(tamt), ...(tv === 'date' ? { by: f.tby.value } : {}) };
      if (!id) d.order = Math.max(-1, ...C.sorted(P().cat).filter(x => x.group === d.group).map(x => x.order ?? 0)) + 1;
      if (f.isdebt.checked && debt) {
        // store the balance as of the start of this month so "paid" is counted from here on
        d.debt = c.debt && x?.debt?.remaining === Math.abs(debt) ? c.debt : { balance: Math.abs(debt) + (x ? Math.max(0, x.spent) : 0), from: cur };
      } else delete d.debt;
      if (f.isauto.checked) {
        const amt = Math.abs(aamt) || d.target.amt; if (!amt) return s.querySelector('#cerr').textContent = 'Indiquez le montant du prélèvement.';
        const day = Math.max(1, Math.min(31, Number(f.aday.value) || 1));
        const same = c.auto && c.auto.day === day && c.auto.amt === amt;
        d.auto = { day, amt, acct: f.aacct.value, payee: f.apayee.value.trim(), from: same ? c.auto.from : C.ymOf(C.todayISO()) };
      } else delete d.auto;
      push([{ k: 'cat', id: cid, d }]); closeSheet(); toast('Catégorie enregistrée');
    };
    s.querySelector('#chide')?.addEventListener('click', () => { push([{ k: 'cat', id, d: { ...c, hidden: !c.hidden } }]); closeSheet(); });
    s.querySelector('#cmove')?.addEventListener('click', () => moveSheet(id));
    s.querySelector('#cdel')?.addEventListener('click', () => {
      const used = [...S.tx].filter(([, t]) => t.cat === id);
      const remove = (target = null) => {
        // assigned money goes back to "À assigner"; the transactions move to the chosen category
        push([...used.map(([tid, t]) => ({ k: 'tx', id: tid, d: { ...t, cat: target } })),
          ...[...S.assign].filter(([, a]) => a.cat === id).map(([aid]) => ({ k: 'assign', id: aid, d: null })),
          { k: 'cat', id, d: null }]);
        closeSheet(); toast('Catégorie supprimée');
      };
      if (!used.length) { if (confirm('Supprimer cette catégorie ?')) remove(); return; }
      const box = document.createElement('div'); box.className = 'card'; box.style.cssText = 'margin-top:12px;box-shadow:none';
      box.innerHTML = `<p style="margin-top:0"><b>${used.length} opération${used.length > 1 ? 's' : ''}</b> ${used.length > 1 ? 'utilisent' : 'utilise'} « ${esc(c.name)} ». Où les ranger ?</p>
        <select class="field" id="cdeltarget">${catOptions('', { none: true, family: false }).replace(`<option value="${id}" `, `<option disabled value="${id}" `)}</select>
        <p class="small muted">L’argent assigné à cette catégorie retourne dans « À assigner ».</p>
        <div class="foot"><button type="button" class="btn danger" id="cdelgo">Supprimer et déplacer</button></div>`;
      s.querySelector('#cf').append(box); box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      box.querySelector('#cdelgo').onclick = () => remove(box.querySelector('#cdeltarget').value || null);
    });
  });
}

function setAssign(cat, amt) { return { k: 'assign', id: C.assignId(cur, cat), d: withOwner({ ym: cur, cat, amt }, C.ownerOf(S.cat.get(cat))) }; }
function moveSheet(id) {
  const r = C.compute(P(), cur), x = r.cats.get(id), over = x.available < 0, fund = over || x.available === 0;
  const others = visibleCats().filter(c => c.id !== id);
  const opts = (filter) => others.filter(filter).map(c => `<option value="${c.id}">${esc(c.name)} · ${dh(r.cats.get(c.id).available)}</option>`).join('');
  sheet(over ? `Couvrir ${esc(catName(id))}` : fund ? `Ajouter à ${esc(catName(id))}` : `Déplacer depuis ${esc(catName(id))}`, `
    <p class="muted" style="margin-top:0">${over ? `Cette enveloppe est dépassée de <b>${dh(-x.available)}</b>. Prenez l’argent dans une autre enveloppe.` : `Disponible : <b>${dh(x.available)}</b>.`}</p>
    <form id="mf"><div class="amount-wrap"><input class="amount-in num" name="amt" inputmode="decimal" value="${fmt(Math.abs(x.available)).replace(/ /g, '')}" autofocus><span>DH</span></div>
    <label class="f">${fund ? 'Prendre dans' : 'Vers'}<select class="field" name="other">${fund ? `<option value="rta">À assigner · ${dh(r.rta)}</option>` + opts(c => r.cats.get(c.id).available > 0) : `<option value="rta">Remettre dans « À assigner »</option>` + opts(() => true)}</select></label>
    <div class="foot"><button class="btn primary" type="submit">${over ? 'Couvrir' : fund ? 'Ajouter' : 'Déplacer'}</button></div></form>`, s => {
    const f = s.querySelector('#mf');
    f.onsubmit = e => {
      e.preventDefault(); const v = Math.abs(evalAmt(f.amt.value)); if (!v) return;
      const from = fund ? f.other.value : id, to = fund ? id : f.other.value;
      const ops = [];
      if (from !== 'rta') ops.push(setAssign(from, r.cats.get(from).assigned - v));
      if (to !== 'rta') ops.push(setAssign(to, r.cats.get(to).assigned + v));
      push(ops); closeSheet(); toast(`${dh(v)} déplacés`);
    };
  });
}

function fillSheet() {
  const { plan, total, left } = C.fillPlan(P(), cur);
  if (!plan.length) return toast('Tous les objectifs sont déjà financés 🎉');
  sheet('⚡ Remplir les objectifs', `<p class="muted" style="margin-top:0">On finance d’abord les dépassements, puis chaque objectif de haut en bas, jusqu’à épuisement de « À assigner ».</p>
    <div class="card" style="box-shadow:none;padding:8px 14px">${plan.map(p => `<div class="kv"><span>${esc(p.name)}</span><b class="num">+ ${dh(p.add)}</b></div>`).join('')}</div>
    <div class="kv" style="margin-top:8px"><span>Total</span><b class="num">${dh(total)}</b></div><div class="kv"><span>Restera à assigner</span><b class="num">${dh(left)}</b></div>
    <div class="foot"><button class="btn primary" id="go">Assigner ${dh(total)}</button></div>`, s => {
    s.querySelector('#go').onclick = () => { push(plan.map(p => setAssign(p.cat, p.newAssigned))); closeSheet(); toast('Objectifs financés ✓'); };
  });
}

function acctSheet(id) {
  const a = id ? S.account.get(id) : { name: '', type: 'bank' }, bal = id ? C.compute(P(), cur).balances.get(id) || 0 : 0;
  sheet(id ? esc(a.name) : 'Nouveau compte', `<form id="af">
    <div class="grid2"><label class="f">Nom<input class="field" name="name" value="${esc(a.name)}" required autofocus></label>
    <label class="f">Type<select class="field" name="type"><option value="bank">Compte bancaire</option><option value="cash" ${a.type === 'cash' ? 'selected' : ''}>Espèces</option><option value="card" ${a.type === 'card' ? 'selected' : ''}>Carte / autre</option></select></label></div>
    <label class="f" style="margin-top:10px">${id ? `Solde réel aujourd’hui <span class="faint">(app : ${dh(bal)})</span>` : 'Solde actuel'}<input class="field num" name="bal" inputmode="decimal" placeholder="${id ? 'pour rapprocher avec la banque' : '0'}"></label>
    <p class="small muted">${id ? 'Si le solde de la banque est différent, une opération d’ajustement est créée (elle passe par « À assigner »).' : 'Le solde de départ arrive dans « À assigner ».'}</p>
    <div class="foot">${id ? `<button type="button" class="btn" id="ahide">${a.hidden ? 'Réafficher' : 'Masquer'}</button>` : ''}<button class="btn primary" type="submit">Enregistrer</button></div></form>`, s => {
    const f = s.querySelector('#af');
    f.onsubmit = e => {
      e.preventDefault();
      const aid = id || 'a' + C.uid(), owner = id ? C.ownerOf(a) : SCOPE();
      const ops = [{ k: 'account', id: aid, d: withOwner({ ...a, name: f.name.value.trim(), type: f.type.value, order: a.order ?? P().account.size }, owner) }];
      if (f.bal.value.trim()) {
        const real = evalAmt(f.bal.value); if (Number.isNaN(real)) return;
        const diff = real - bal;
        if (diff) ops.push({ k: 'tx', id: 't' + C.uid(), d: withOwner({ date: C.todayISO(), amt: diff, cat: 'income', acct: aid, payee: id ? 'Ajustement de rapprochement' : 'Solde initial', memo: '', by: ME.id }, owner) });
      }
      push(ops); closeSheet(); toast('Compte enregistré');
    };
    s.querySelector('#ahide')?.addEventListener('click', () => { push([{ k: 'account', id, d: { ...a, hidden: !a.hidden } }]); closeSheet(); });
  });
}

function groupSheet(id) {
  const g = id ? S.group.get(id) : { name: '' };
  sheet(id ? 'Renommer le groupe' : 'Nouveau groupe', `<form id="gf"><label class="f">Nom<input class="field" name="name" value="${esc(g.name)}" required autofocus></label>
    <div class="foot">${id ? '<button type="button" class="btn danger" id="gdel">Supprimer</button>' : ''}<button class="btn primary">Enregistrer</button></div></form>`, s => {
    s.querySelector('#gf').onsubmit = e => { e.preventDefault(); push([{ k: 'group', id: id || 'g' + C.uid(), d: withOwner({ ...g, name: e.target.name.value.trim(), order: g.order ?? P().group.size }, id ? C.ownerOf(g) : SCOPE()) }]); closeSheet(); };
    s.querySelector('#gdel')?.addEventListener('click', () => { if ([...S.cat.values()].some(c => c.group === id)) return toast('Videz d’abord le groupe (déplacez ses catégories).'); push([{ k: 'group', id, d: null }]); closeSheet(); });
  });
}

function inviteSheet() {
  sheet('Inviter quelqu’un', `<form id="if"><label class="f">Prénom (affiché dans l’app)<input class="field" name="name" placeholder="Maman" required autofocus></label>
    <div class="setting"><div class="t"><b>Accès complet (administrateur)</b><span>Sinon : voit uniquement les enveloppes partagées et ajoute ses dépenses.</span></div><label class="toggle"><input type="checkbox" name="admin"><span></span></label></div>
    <div class="foot"><button class="btn primary">Créer l’invitation</button></div></form><div id="ires"></div>`, s => {
    s.querySelector('#if').onsubmit = async e => {
      e.preventDefault();
      try {
        const { code } = await B.invite({ name: e.target.name.value.trim(), role: e.target.admin.checked ? 'admin' : 'member' });
        const link = `${location.origin}${location.pathname}#invite=${code}`;
        s.querySelector('#if').classList.add('hide');
        s.querySelector('#ires').innerHTML = `<p>Envoyez ce lien (WhatsApp…) — valable 7 jours, une seule fois :</p><div class="bigcode">${code}</div><div class="code" style="margin-top:10px">${esc(link)}</div>
          <div class="foot"><button class="btn primary" id="copy">Copier le lien</button>${navigator.share ? '<button class="btn" id="share">Partager…</button>' : ''}</div>`;
        s.querySelector('#copy').onclick = () => navigator.clipboard?.writeText(link).then(() => toast('Lien copié'));
        s.querySelector('#share')?.addEventListener('click', () => navigator.share({ title: 'Budget de la maison', text: 'Rejoins notre budget :', url: link }).catch(() => {}));
      } catch (err) { toast(err.message); }
    };
  });
}

function tokenSheet() {
  sheet('Nouvelle clé d’accès', `<form id="kf">
    <label class="f">Usage<select class="field" name="scope"><option value="quick">📱 Ajout rapide (Raccourci iPhone, SMS banque)</option><option value="board">🧊 Tableau du frigo (lecture seule)</option></select></label>
    <div class="grid2" style="margin-top:10px"><label class="f">Nom<input class="field" name="name" placeholder="iPhone de Maman" required></label>
    <label class="f">Agit au nom de<select class="field" name="user">${MEMBERS.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></label></div>
    <div class="foot"><button class="btn primary">Créer</button></div></form><div id="kres"></div>`, s => {
    s.querySelector('#kf').onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      try {
        const { token } = await B.token({ name: f.name.value.trim(), scope: f.scope.value, user: f.user.value });
        const base = location.origin;
        f.classList.add('hide');
        s.querySelector('#kres').innerHTML = `<p><b>Copiez cette clé maintenant</b>, elle ne sera plus affichée :</p><div class="code">${esc(token)}</div>` + (f.scope.value === 'quick'
          ? `<p class="small">Dans <b>Raccourcis</b> → action « Obtenir le contenu de l’URL » :</p><div class="code">POST ${esc(base)}/api/quick
En-tête  Authorization: Bearer ${esc(token)}
JSON     {"amount": "250", "payee": "Marjane"}
   ou    {"text": "<texte du SMS de la banque>"}</div><p class="small muted">La réponse dit ce qu’il reste dans l’enveloppe (« Courses : il reste 1 240 DH »). Le guide complet est dans le README.</p>`
          : `<p class="small">Le tableau du frigo lit :</p><div class="code">GET ${esc(base)}/api/board
En-tête  Authorization: Bearer ${esc(token)}</div>`) + `<div class="foot"><button class="btn primary" id="kcopy">Copier la clé</button></div>`;
        s.querySelector('#kcopy').onclick = () => navigator.clipboard?.writeText(token).then(() => toast('Clé copiée'));
        loadTokens();
      } catch (err) { toast(err.message); }
    };
  });
}

function profileSheet() {
  sheet('Mon profil', `<form id="pf"><label class="f">Prénom<input class="field" name="name" value="${esc(ME.name)}" required></label>
    <label class="f" style="margin-top:10px">Couleur<input class="field" type="color" name="color" value="${esc(ME.color)}" style="height:46px;padding:4px"></label>
    <div class="foot"><button class="btn primary">Enregistrer</button></div></form>`, s => {
    s.querySelector('#pf').onsubmit = async e => { e.preventDefault(); try { await B.profile({ name: e.target.name.value, color: e.target.color.value }); closeSheet(); await pull(true); toast('Profil mis à jour'); } catch (err) { toast(err.message); } };
  });
}
function passwordSheet() {
  sheet('Changer le mot de passe', `<form id="pwf"><label class="f">Mot de passe actuel<input class="field" type="password" name="current" autocomplete="current-password" required></label>
    <label class="f" style="margin-top:10px">Nouveau mot de passe (8+ caractères)<input class="field" type="password" name="next" minlength="8" autocomplete="new-password" required></label>
    <div class="err" id="pwerr"></div><div class="foot"><button class="btn primary">Changer</button></div></form>`, s => {
    s.querySelector('#pwf').onsubmit = async e => { e.preventDefault(); try { await B.password({ current: e.target.current.value, next: e.target.next.value }); closeSheet(); toast('Mot de passe changé'); } catch (err) { s.querySelector('#pwerr').textContent = err.message; } };
  });
}

/* ---------- import / export ---------- */
function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
function exportJSON() { download(`budget-${C.todayISO()}.json`, JSON.stringify({ app: 'budget-v2', exported: new Date().toISOString(), items: C.KINDS.flatMap(k => [...S[k]].map(([id, d]) => ({ k, id, d }))) }, null, 1), 'application/json'); }
function exportCSV() {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Date', 'Montant (DH)', 'Catégorie', 'Bénéficiaire', 'Compte', 'Vers', 'Note', 'Qui'].join(';')];
  for (const [, t] of [...S.tx].sort((a, b) => a[1].date.localeCompare(b[1].date))) rows.push([t.date, (t.amt / 100).toFixed(2).replace('.', ','), q(t.to ? 'Virement' : catName(t.cat)), q(t.payee), q(acctName(t.acct)), q(t.to ? acctName(t.to) : ''), q(t.memo), q(member(t.by).name)].join(';'));
  download(`operations-${C.todayISO()}.csv`, '﻿' + rows.join('\n'), 'text/csv');
}
async function importJSON(file) {
  try {
    const j = JSON.parse(await file.text()); if (!Array.isArray(j.items)) throw new Error();
    if (!confirm(`Remplacer toutes les données par cette sauvegarde (${j.items.length} éléments) ?`)) return;
    const keep = new Set(j.items.map(i => i.k + ':' + i.id));
    const ops = C.KINDS.flatMap(k => [...S[k].keys()].filter(id => !keep.has(k + ':' + id)).map(id => ({ k, id, d: null })));
    push([...ops, ...j.items.filter(i => C.KINDS.includes(i.k))]); toast('Sauvegarde importée');
  } catch { toast('Fichier invalide'); }
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-tab],[data-go],[data-act],[data-cat],[data-move],[data-tx],[data-addcat],[data-acct],[data-approve],[data-role],[data-rmmember],[data-rmtoken],[data-gmove],[data-cmove],[data-group],[data-newcatin],[data-trip],[data-texp],[data-edittrip]');
  if (!el || el.closest('.sheet')) return;
  const d = el.dataset;
  if (d.tab || d.go) { tab = d.tab || d.go; showAll = 0; if (d.tab === 'trips' || d.go === 'trips') tripId = d.trip || null; render(); scrollTo(0, 0); return; }
  if (d.trip !== undefined) { tab = 'trips'; tripId = d.trip || null; render(); scrollTo(0, 0); return; }
  if (d.texp) return texpSheet(d.texp);
  if (d.edittrip !== undefined) return tripSheet(d.edittrip || null);
  if (d.cat) return catSheet(d.cat);
  if (d.move) return moveSheet(d.move);
  if (d.tx) return txSheet(d.tx);
  if (d.addcat) return txSheet(null, { cat: d.addcat });
  if (d.acct) { if (filt.acct === d.acct && el.classList.contains('on')) return acctSheet(d.acct); filt.acct = filt.acct === d.acct ? '' : d.acct; return render(); }
  if (d.approve) {
    const t = S.tx.get(d.approve), cat = document.querySelector(`[data-revcat="${d.approve}"]`)?.value || null;
    if (!cat) return toast('Choisissez une catégorie');
    const { review, ...rest } = t, scope = scopeOfCat(cat);
    const nd = withOwner({ ...rest, owner: undefined, cat, amt: cat === 'income' ? Math.abs(t.amt) : t.amt, acct: C.ownerOf(t) === scope ? t.acct : defaultAcctFor(scope) }, scope);
    if (!nd.owner) delete nd.owner;
    push(saveTxOps(d.approve, t, nd)); return toast('Validée ✓');
  }
  if (d.role) { const m = MEMBERS.find(x => x.id === d.role); return B.member({ id: m.id, role: m.role === 'admin' ? 'member' : 'admin' }).then(() => pull(true)).catch(err => toast(err.message)); }
  if (d.rmmember) { if (!confirm('Retirer ce membre ? Ses opérations restent dans le budget.')) return; return B.member({ id: d.rmmember, remove: 1 }).then(() => pull(true)).catch(err => toast(err.message)); }
  if (d.rmtoken) { if (!confirm('Révoquer cette clé ? Les raccourcis qui l’utilisent cesseront de fonctionner.')) return; return B.token({ remove: d.rmtoken }).then(loadTokens); }
  if (d.group) return groupSheet(d.group);
  if (d.newcatin) return catSheet(null, d.newcatin);
  if (d.gmove || d.cmove) {
    const [id, dir] = (d.gmove || d.cmove).split(':'), kind = d.gmove ? 'group' : 'cat';
    const list = kind === 'group' ? C.sorted(P().group) : C.sorted(P().cat).filter(c => c.group === S.cat.get(id).group);
    const i = list.findIndex(x => x.id === id), j = i + Number(dir); if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    return push(list.map((x, n) => { const { id: xid, ...rest } = x; return { k: kind, id: xid, d: { ...rest, order: n } }; }));
  }
  switch (d.act) {
    case 'fill': return fillSheet();
    case 'copyprev': {
      const prev = C.addMonth(cur, -1), ops = visibleCats().map(c => ({ c, a: S.assign.get(C.assignId(prev, c.id))?.amt || 0 })).filter(x => x.a).map(x => setAssign(x.c.id, x.a));
      if (!ops.length) return toast('Rien d’assigné le mois dernier'); if (!confirm(`Assigner comme en ${monthName(prev)} (${ops.length} catégories) ?`)) return; return push(ops);
    }
    case 'newcat': return catSheet(null);
    case 'newgroup': return groupSheet(null);
    case 'newacct': return acctSheet(null);
    case 'invite': return inviteSheet();
    case 'newtoken': return tokenSheet();
    case 'profile': return profileSheet();
    case 'password': return passwordSheet();
    case 'logout': return (async () => { if (queue.length) await flush(); try { await B.logout(); } catch {} localStorage.removeItem(cacheKey()); location.reload(); })();
    case 'export': return exportJSON();
    case 'csv': return exportCSV();
    case 'more': showAll++; return render();
    case 'resetdemo': if (confirm('Réinitialiser les données de démo ?')) { Demo.reset(); pull(true); } return;
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.assign) {
    const v = evalAmt(t.value);
    if (Number.isNaN(v)) { toast('Montant invalide'); return render(); }
    push([setAssign(t.dataset.assign, v)]);
  }
  if (t.id === 'fcat') { filt.cat = t.value; render(); }
  if (t.id === 'fby') { filt.by = t.value; render(); }
  if (t.id === 'importFile' && t.files[0]) importJSON(t.files[0]);
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset?.assign) { e.preventDefault(); const all = [...document.querySelectorAll('[data-assign]')], i = all.indexOf(e.target); (all[i + 1] || e.target).focus(); e.target.blur?.(); } });
let qT; document.addEventListener('input', e => { if (e.target.id === 'fq') { clearTimeout(qT); qT = setTimeout(() => { filt.q = e.target.value; render(); const q = $('#fq'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250); } });
document.addEventListener('focusin', e => { if (e.target.dataset?.assign) setTimeout(() => e.target.select(), 0); });
$('#prevM').onclick = () => { cur = C.addMonth(cur, -1); render(); };
$('#nextM').onclick = () => { cur = C.addMonth(cur, 1); render(); };
$('#todayM').onclick = () => { cur = C.ymOf(C.todayISO()); render(); };
$('#fab').onclick = () => (tab === 'trips' && tripId && S.trip.has(tripId) ? texpSheet(null) : tab === 'trips' ? tripSheet(null) : txSheet(null));
$('#addBtn').onclick = () => $('#fab').onclick();
$('#meBtn').onclick = () => { tab = 'settings'; render(); };
$('#demoSwitch').onclick = async () => { Demo.switchUser(); await pull(true); toast(`Vous voyez l’app comme ${ME.name}`); };

/* ---------- auth screens ---------- */
function showAuth(mode, info = '') {
  ME = null; $('#app').classList.add('hide'); const a = $('#auth'); a.classList.remove('hide');
  const code = (location.hash.match(/invite=([A-Z0-9]+)/i) || [])[1] || '';
  const T = { setup: ['Bienvenue 👋', 'Créez le compte administrateur avec le code de configuration (SETUP_TOKEN).', 'Créer mon compte'], login: ['Budget de la maison', 'Connectez-vous pour voir vos enveloppes.', 'Se connecter'], join: ['Rejoindre le budget', 'Choisissez votre identifiant et votre mot de passe.', 'Rejoindre'] }[mode];
  a.innerHTML = `<div class="card"><img src="icon.svg" alt="" width="52" height="52"><h1>${T[0]}</h1><p class="muted" style="margin-top:0">${T[1]}</p>
    <form id="af" class="stack">
      ${mode === 'setup' ? `<label class="f">Code de configuration<input class="field" name="token" required autocomplete="off"></label><label class="f">Votre prénom<input class="field" name="name" placeholder="Papa" required></label>` : ''}
      ${mode === 'join' ? `<label class="f">Code d’invitation<input class="field" name="code" value="${esc(code)}" required style="text-transform:uppercase;letter-spacing:.1em"></label>` : ''}
      <label class="f">Identifiant<input class="field" name="username" autocomplete="username" autocapitalize="none" required></label>
      <label class="f">Mot de passe<input class="field" type="password" name="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" ${mode === 'login' ? '' : 'minlength="8"'} required></label>
      <button class="btn primary block" type="submit">${T[2]}</button><div class="err" id="aerr">${esc(info)}</div>
    </form>${mode === 'login' ? `<p class="small muted" style="margin-bottom:0">Invité(e) ? <button class="link" id="tojoin">J’ai un code d’invitation</button></p>` : mode === 'join' ? `<p class="small muted" style="margin-bottom:0"><button class="link" id="tologin">J’ai déjà un compte</button></p>` : ''}</div>`;
  a.querySelector('#tojoin')?.addEventListener('click', () => showAuth('join'));
  a.querySelector('#tologin')?.addEventListener('click', () => showAuth('login'));
  a.querySelector('#af').onsubmit = async e => {
    e.preventDefault(); const f = e.target, btn = f.querySelector('button[type=submit]'); btn.disabled = true;
    const el = n => f.elements.namedItem(n)?.value?.trim();
    const body = { username: el('username').toLowerCase(), password: f.password.value, token: el('token'), name: el('name'), code: el('code') };
    try { await B[mode](body); if (mode === 'join') history.replaceState(null, '', location.pathname); await start(); }
    catch (err) { a.querySelector('#aerr').textContent = err.message; btn.disabled = false; }
  };
}
async function start() {
  let st;
  try { st = await B.status(); }
  catch { // offline: use the cached copy if we have one
    const last = localStorage.getItem('budget-last-user');
    if (last && loadCache(last)) { enterApp(); setSync('off'); return; }
    return showAuth('login', 'Impossible de joindre le serveur.');
  }
  if (st.needsSetup) return showAuth('setup');
  if (!st.user) return showAuth(/invite=/.test(location.hash) ? 'join' : 'login');
  ME = st.user; try { localStorage.setItem('budget-last-user', ME.id); } catch {}
  const cached = !DEMO && loadCache(ME.id);
  if (cached) enterApp();
  await pull(!cached);
  enterApp(); flush();
}
function enterApp() { $('#auth').classList.add('hide'); $('#app').classList.remove('hide'); render(); }

start();
if (!DEMO && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
let rT; addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(() => { if (tab === 'reports' && ME) mountCharts(); }, 150); });
