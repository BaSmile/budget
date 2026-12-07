// Shared budget logic — used by the browser app AND the Cloudflare Worker.
// Money is always an integer number of centimes. Months are "YYYY-MM".

export const TZ = 'Africa/Casablanca';

/* ---------- dates ---------- */
export const todayISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
export const ymOf = iso => String(iso).slice(0, 7);
export const addMonth = (ym, n) => {
  let [y, m] = ym.split('-').map(Number);
  m += n; y += Math.floor((m - 1) / 12); m = ((m - 1) % 12 + 12) % 12 + 1;
  return `${y}-${String(m).padStart(2, '0')}`;
};
export const monthsBetween = (a, b) => { // b - a, in months
  const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
};
export const daysInMonth = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };

/* ---------- money ---------- */
export const parseAmount = s => {
  const t = String(s ?? '').replace(/[\s  ]/g, '').replace(/(dhs?|mad)$/i, '').replace(',', '.');
  if (!t) return 0;
  const v = Number(t);
  return Number.isFinite(v) ? Math.round(v * 100) : NaN;
};
const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmt = c => { c = c || 0; return (c % 100 === 0 ? nf0 : nf2).format(c / 100).replace(/ /g, ' '); };
export const dh = c => fmt(c) + ' DH';

/* ---------- state ---------- */
export const KINDS = ['group', 'cat', 'account', 'assign', 'tx', 'settings', 'trip', 'texp'];
export const emptyState = () => Object.fromEntries(KINDS.map(k => [k, new Map()]));
export const sorted = map => [...map.entries()].map(([id, d]) => ({ id, ...d })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(b.name));
export const assignId = (ym, cat) => `${ym}|${cat}`;

/* Budgets ("scopes"): items without `owner` form the family budget (run by the admin, with
   shared envelopes). Items with `owner: <userId>` form that person's private budget: their own
   accounts, income, Ready to Assign and categories. Nobody else ever receives them, admin included. */
export const ownerOf = d => (d && d.owner) || '';
export function scopeState(S, owner = '') {
  const out = emptyState();
  for (const k of KINDS) for (const [id, d] of S[k]) if (ownerOf(d) === owner) out[k].set(id, d);
  return out;
}
export const norm = s => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/* ---------- the zero-based engine ----------
   available(cat, month) = Σ assigned − Σ spent, for every month up to and including that one
   (positive and negative balances roll over, like YNAB/Actual).
   Ready to Assign = income + uncategorised activity − everything ever assigned.
   Invariant: cash in accounts = Ready to Assign + Σ available.                                */
export function compute(S, ym, today = todayISO()) {
  const assigned = new Map(), activity = new Map(); // key cat -> Map(ym -> centimes)
  const bump = (m, cat, k, v) => { let x = m.get(cat); if (!x) m.set(cat, x = new Map()); x.set(k, (x.get(k) || 0) + v); };
  let income = 0, uncategorised = 0, totalAssigned = 0, incomeThisMonth = 0;
  const balances = new Map();
  for (const [, a] of S.assign) { if (!a.amt) continue; bump(assigned, a.cat, a.ym, a.amt); totalAssigned += a.amt; }
  for (const [, t] of S.tx) {
    if (t.to) { // transfer between accounts: no budget effect
      balances.set(t.acct, (balances.get(t.acct) || 0) - Math.abs(t.amt));
      balances.set(t.to, (balances.get(t.to) || 0) + Math.abs(t.amt));
      continue;
    }
    balances.set(t.acct, (balances.get(t.acct) || 0) + t.amt);
    if (t.cat === 'income') { income += t.amt; if (ymOf(t.date) === ym) incomeThisMonth += t.amt; }
    else if (!t.cat || !S.cat.has(t.cat)) uncategorised += t.amt;
    else bump(activity, t.cat, ymOf(t.date), t.amt);
  }
  const sumUpTo = (m, last) => { let s = 0; if (m) for (const [k, v] of m) if (k <= last) s += v; return s; };
  const cats = new Map();
  let monthAssigned = 0, monthSpent = 0, overspent = 0, underfunded = 0;
  const prev = addMonth(ym, -1);
  for (const [id, c] of S.cat) {
    const A = assigned.get(id), T = activity.get(id);
    const carry = sumUpTo(A, prev) + sumUpTo(T, prev);
    const as = A?.get(ym) || 0, act = T?.get(ym) || 0;
    const available = carry + as + act;
    const need = targetNeed(c, ym, carry, as);
    let debt = null;
    if (c.debt?.balance) {
      const from = c.debt.from || '0000-00';
      let paid = 0; if (T) for (const [k, v] of T) if (k >= from && k <= ym) paid -= v;
      const remaining = Math.max(0, c.debt.balance - paid);
      const per = c.target?.amt || 0;
      const months = per ? Math.ceil(remaining / per) : null;
      const paidNow = -act >= per; // this month's instalment already gone out
      debt = { remaining, paid, months, end: months ? addMonth(ym, paidNow ? months : months - 1) : null };
    }
    const funded = Math.max(0, carry + as);
    const status = available < 0 ? 'over' : need > 0 ? 'under' : c.target?.amt ? 'ok' : 'none';
    cats.set(id, { carry, assigned: as, activity: act, spent: -act, available, need, status, debt, funded });
    monthAssigned += as; monthSpent += -act;
    if (available < 0) overspent += -available;
    underfunded += need;
  }
  const rta = income + uncategorised - totalAssigned;
  let days = null;
  if (ym === ymOf(today)) days = daysInMonth(ym) - Number(today.slice(8, 10)) + 1;
  else if (ym > ymOf(today)) days = daysInMonth(ym);
  return { ym, cats, rta, income, incomeThisMonth, monthAssigned, monthSpent, overspent, underfunded, balances, days, uncategorised };
}

/* target types
   monthly : put aside `amt` every month (bills, subscriptions, debt payments)
   refill  : have `amt` available at the start of each month (groceries, fuel)
   date    : reach `amt` by month `by` (Aïd, holidays, school start)              */
export function targetNeed(c, ym, carry, assignedNow) {
  const t = c.target; if (!t || !t.amt) return 0;
  if (t.type === 'refill') return Math.max(0, t.amt - carry - assignedNow);
  if (t.type === 'date') {
    if (!t.by || ym > t.by) return 0;
    const left = monthsBetween(ym, t.by) + 1;
    const per = Math.ceil(Math.max(0, t.amt - carry) / left);
    return Math.max(0, per - assignedNow);
  }
  return Math.max(0, t.amt - assignedNow); // monthly
}

export function catsInOrder(S) {
  const groups = sorted(S.group), out = [];
  for (const g of groups) for (const c of sorted(S.cat).filter(c => c.group === g.id)) out.push(c);
  for (const c of sorted(S.cat).filter(c => !S.group.has(c.group))) out.push(c);
  return out;
}

/* One tap: fund every target, top to bottom, until Ready to Assign hits zero.
   Overspent envelopes are covered first.                                     */
export function fillPlan(S, ym) {
  const r = compute(S, ym); let left = r.rta; const plan = [];
  const order = catsInOrder(S).filter(c => !c.hidden);
  for (const pass of ['over', 'need']) for (const c of order) {
    if (left <= 0) break;
    const x = r.cats.get(c.id);
    const want = pass === 'over' ? Math.max(0, -x.available) : x.need;
    if (want <= 0) continue;
    const add = Math.min(want, left); left -= add;
    const p = plan.find(p => p.cat === c.id);
    if (p) p.add += add; else plan.push({ cat: c.id, name: c.name, add, newAssigned: x.assigned });
  }
  for (const p of plan) p.newAssigned = r.cats.get(p.cat).assigned + p.add;
  return { plan, total: plan.reduce((s, p) => s + p.add, 0), left };
}

/* Auto-debits: a category can carry `auto: {day, amt, acct, payee, from}`.
   Each month (from `from` on) the transaction is created on its day. Ids are deterministic,
   so it is never created twice — and if you delete one, it stays deleted.               */
export function dueAutoTx(S, today = todayISO(), knownIds = null) {
  const out = [], cur = ymOf(today), dd = Number(today.slice(8, 10));
  for (const [cid, c] of S.cat) {
    const a = c.auto; if (!a || !a.amt || !a.day || c.hidden) continue;
    for (let m = a.from || cur; m <= cur; m = addMonth(m, 1)) {
      const day = Math.min(a.day, daysInMonth(m));
      if (m === cur && day > dd) break;
      const id = `auto-${cid}-${m}`;
      if (knownIds ? knownIds.has(id) : S.tx.has(id)) continue;
      const d = { date: `${m}-${String(day).padStart(2, '0')}`, amt: -Math.abs(a.amt), cat: cid, acct: a.acct || firstAccount(scopeState(S, ownerOf(c))), payee: a.payee || c.name, memo: 'Prélèvement automatique', auto: 1, by: 'auto' };
      if (c.owner) d.owner = c.owner;
      out.push({ id, d });
    }
  }
  return out;
}
export const firstAccount = S => sorted(S.account).find(a => !a.hidden)?.id || '';

export function upcomingAuto(S, today = todayISO(), horizon = 10) {
  const out = [], cur = ymOf(today), dd = Number(today.slice(8, 10));
  for (const [cid, c] of S.cat) {
    const a = c.auto; if (!a || !a.amt || !a.day || c.hidden) continue;
    let m = cur, day = Math.min(a.day, daysInMonth(m));
    if (day < dd || S.tx.has(`auto-${cid}-${m}`)) { m = addMonth(cur, 1); day = Math.min(a.day, daysInMonth(m)); }
    const inDays = m === cur ? day - dd : daysInMonth(cur) - dd + day;
    if (inDays <= horizon) out.push({ cat: cid, name: c.name, amt: a.amt, date: `${m}-${String(day).padStart(2, '0')}`, inDays });
  }
  return out.sort((a, b) => a.inDays - b.inDays);
}

/* Payee memory: the category last used for a payee. */
export function guessCategory(S, payee) {
  const p = norm(payee); if (!p) return null;
  let best = null;
  for (const [, t] of S.tx) if (t.cat && norm(t.payee) === p && (!best || t.date > best.date)) best = t;
  if (best) return best.cat;
  const near = q => q.length >= 4 && p.length >= 4 && (q.includes(p) || p.includes(q)); // "MARJANE HAY RIAD" ~ "Marjane"
  for (const [, t] of S.tx) if (t.cat && t.cat !== 'income' && near(norm(t.payee)) && (!best || t.date > best.date)) best = t;
  return best?.cat ?? null;
}

/* Bank SMS → {amt (signed centimes), payee}. Works with typical Moroccan bank formats:
   "Paiement de 250,00 MAD chez MARJANE le 12/11", "Votre compte a été crédité de 12 000,00 DH" … */
export function parseBankText(text) {
  const s = String(text || '').replace(/[  ]/g, ' ');
  const num = '(\\d{1,3}(?:[ .]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
  const re = new RegExp(`(?:(?:MAD|DHS?)\\s*${num})|(?:${num}\\s*(?:MAD|DHS?)\\b)`, 'i');
  const m = s.match(re); if (!m) return null;
  let raw = (m[1] || m[2]).replace(/ /g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(raw)) raw = raw.replace(/\./g, '');
  const amt = Math.round(Number(raw.replace(',', '.')) * 100);
  if (!Number.isFinite(amt) || !amt) return null;
  const isIn = /(cr[ée]dit[ée]|virement re[çc]u|versement|re[çc]u|salaire)/i.test(s) && !/d[ée]bit/i.test(s);
  let payee = '';
  const pm = s.match(/(?:chez|aupr[eè]s de|at|marchand|commer[çc]ant)\s*:?\s*([A-Z0-9][\w&'.\- ]{1,40}?)(?=\s+(?:le|du|au|à|a|on|,)\b|[,.;\n]|$)/i);
  if (pm) payee = pm[1].trim();
  return { amt: isIn ? amt : -amt, payee };
}

/* What a household member is allowed to see. Admins see everything; members see shared
   envelopes, their transactions and their own entries.                                 */
export function canSeeItem(kind, d, me, isSharedCat, tripMembers = () => null) {
  if (kind === 'trip') return (d.members || []).includes(me.id); // trips: whoever created it + whoever it is shared with
  if (kind === 'texp') return (tripMembers(d.trip) || []).includes(me.id);
  if (d.owner) return d.owner === me.id; // a private budget is seen by its owner only
  if (me.role === 'admin') return true;
  if (kind === 'group' || kind === 'account' || kind === 'settings') return true;
  if (kind === 'cat') return !!d.shared;
  if (kind === 'assign') return isSharedCat(d.cat);
  if (kind === 'tx') return d.by === me.id || (!d.to && isSharedCat(d.cat));
  return false;
}

/* Starting categories (BSmile's YNAB setup). Amounts in centimes. */
export function seedItems() {
  const G = [
    ['g-debt', 'Dettes', [['c-decouvert', 'Découvert', 500000], ['c-thermomix', 'Crédit Thermomix', 80000]]],
    ['g-home', 'Maison', [['c-house', 'Maison', 581731], ['c-eau', 'Eau / Électricité', 50000], ['c-fibre', 'Fibre', 31500]]],
    ['g-kids', 'Enfant', [['c-creche', 'Crèche', 260000]]],
    ['g-life', 'Vie quotidienne', [['c-courses', 'Courses', 0, 'refill', true], ['c-gasoil', 'Gasoil', 120000, 'refill', true]]],
    ['g-bills', 'Factures & abonnements', [['c-phone', 'Téléphone', 55528], ['c-claude', 'Claude', 25000], ['c-youtube', 'YouTube', 11000], ['c-google', 'Google', 9900], ['c-spotify', 'Spotify', 6000], ['c-glovo', 'Glovo', 2000], ['c-abo', 'Autres abonnements', 20000]]],
  ];
  const items = [];
  G.forEach(([gid, gname, cats], gi) => {
    items.push({ k: 'group', id: gid, d: { name: gname, order: gi } });
    cats.forEach(([cid, name, amt, type, shared], ci) => items.push({ k: 'cat', id: cid, d: { group: gid, name, order: ci, shared: !!shared, target: { type: type || 'monthly', amt } } }));
  });
  items.push({ k: 'account', id: 'a-main', d: { name: 'Compte courant', type: 'bank', order: 0 } });
  items.push({ k: 'account', id: 'a-cash', d: { name: 'Espèces', type: 'cash', order: 1 } });
  items.push({ k: 'settings', id: 'main', d: { name: 'Budget de la maison' } });
  return items;
}

/* Starting private budget for a household member (they rename / delete freely). */
export function seedPersonal(uid) {
  const p = `p-${uid}-`, items = [];
  const G = [
    ['quot', 'Quotidien', [['resto', 'Restaurants & cafés', 0], ['transport', 'Transport', 0], ['tel', 'Téléphone', 0]]],
    ['moi', 'Pour moi', [['vet', 'Vêtements', 0], ['soins', 'Soins & bien-être', 0], ['loisirs', 'Loisirs', 0], ['cadeaux', 'Cadeaux', 0]]],
    ['epargne', 'Épargne', [['imprevus', 'Imprévus', 0], ['projets', 'Projets', 0]]],
  ];
  G.forEach(([g, gname, cats], gi) => {
    items.push({ k: 'group', id: p + g, d: { name: gname, order: gi, owner: uid } });
    cats.forEach(([c, name, amt], ci) => items.push({ k: 'cat', id: p + c, d: { group: p + g, name, order: ci, owner: uid, target: { type: 'monthly', amt } } }));
  });
  items.push({ k: 'account', id: p + 'compte', d: { name: 'Mon compte', type: 'bank', order: 0, owner: uid } });
  items.push({ k: 'account', id: p + 'cash', d: { name: 'Mes espèces', type: 'cash', order: 1, owner: uid } });
  items.push({ k: 'settings', id: p + 'seeded', d: { seeded: 1, owner: uid } });
  return items;
}

/* ---------- trips ----------
   trip: {name, start: 'YYYY-MM-DD', end: 'YYYY-MM-DD', budget (centimes of `cur`), cur: 'EUR', rate: DH per 1 unit (optional),
          members: [userId…], by}
   texp: {trip, date, amt (centimes of the trip currency, > 0), cat, note, by, whole: 1 if spread over the whole trip}
   The daily budget is "adjusted" every day (Trail Wallet style): what is left of the pool divided by the days left,
   so a cheap day gives more to the next days and an expensive day takes from them. Spread expenses (hotel, flights)
   and anything dated outside the trip come out of the pool before it is split into days.                        */
export const TRIP_CATS = [
  ['logement', 'Logement', '🛏'], ['repas', 'Repas', '🍽'], ['transport', 'Transport', '🚕'], ['activites', 'Activités', '🎟'],
  ['courses', 'Courses', '🛒'], ['shopping', 'Shopping', '🛍'], ['autre', 'Autre', '•'],
];
export const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);

export function tripSummary(trip, expenses, today = todayISO()) {
  const N = Math.max(1, daysBetween(trip.start, trip.end) + 1);
  const exps = expenses.filter(e => e.amt > 0);
  const inTrip = e => !e.whole && e.date >= trip.start && e.date <= trip.end;
  const spread = exps.filter(e => !inTrip(e)).reduce((s, e) => s + e.amt, 0);
  const spent = exps.reduce((s, e) => s + e.amt, 0);
  const pool = trip.budget - spread; // what can be spent day by day
  const status = today < trip.start ? 'soon' : today > trip.end ? 'done' : 'live';
  const ti = status === 'live' ? daysBetween(trip.start, today) : null;
  const firstFuture = status === 'soon' ? 0 : status === 'live' ? ti + 1 : N; // days not lived yet share what is left evenly
  const days = [];
  let before = 0, futureShare = null;
  for (let i = 0; i < N; i++) {
    const date = addDays(trip.start, i);
    const list = exps.filter(e => inTrip(e) && e.date === date);
    const daySpent = list.reduce((s, e) => s + e.amt, 0);
    if (i === firstFuture) futureShare = Math.floor((pool - before) / (N - i));
    const allowance = i >= firstFuture ? futureShare : Math.floor((pool - before) / (N - i)); // adjusted daily budget
    days.push({ i, date, spent: daySpent, allowance, left: allowance - daySpent, list, future: i >= firstFuture });
    before += daySpent;
  }
  const todayDay = ti != null ? days[ti] : null;
  const spentThrough = ti != null ? days.slice(0, ti + 1).reduce((s, d) => s + d.spent, 0) : null;
  const tomorrow = ti != null && ti < N - 1 ? Math.floor((pool - spentThrough) / (N - ti - 1)) : null;
  const byCat = new Map(), byWho = new Map();
  for (const e of exps) { byCat.set(e.cat || 'autre', (byCat.get(e.cat || 'autre') || 0) + e.amt); byWho.set(e.by, (byWho.get(e.by) || 0) + e.amt); }
  const lived = status === 'done' ? N : status === 'live' ? ti + 1 : 0;
  const dayTotals = days.slice(0, lived).map(d => d.spent);
  return {
    N, status, startsIn: status === 'soon' ? daysBetween(today, trip.start) : null, dayIndex: ti,
    budget: trip.budget, spent, left: trip.budget - spent, spread, pool, perDayPlanned: Math.floor(pool / N),
    days, today: todayDay, tomorrow,
    avgPerDay: lived ? Math.round(dayTotals.reduce((a, b) => a + b, 0) / lived) : 0,
    maxDay: lived ? days.slice(0, lived).reduce((m, d) => d.spent > m.spent ? d : m) : null,
    byCat: [...byCat].sort((a, b) => b[1] - a[1]), byWho: [...byWho].sort((a, b) => b[1] - a[1]),
  };
}

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
