// Unit tests for the budget engine (public/core.js). Run: npm test  (Node 20+, no dependencies)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../public/core.js';

const state = items => { const S = C.emptyState(); for (const i of items) S[i.k].set(i.id, i.d); return S; };
const base = () => C.seedItems();
const tx = (id, d) => ({ k: 'tx', id, d: { acct: 'a-main', payee: '', memo: '', by: 'u1', ...d } });
const asg = (ym, cat, amt) => ({ k: 'assign', id: C.assignId(ym, cat), d: { ym, cat, amt } });

test('money parsing and formatting', () => {
  assert.equal(C.parseAmount('5 817,31'), 581731);
  assert.equal(C.parseAmount('250 DH'), 25000);
  assert.equal(C.dh(581731).replace(/ /g, ' '), '5 817,31 DH');
  assert.equal(C.dh(300000).replace(/ /g, ' '), '3 000 DH');
});

test('ready to assign and the cash invariant', () => {
  const S = state([...base(),
    tx('i', { date: '2026-11-01', amt: 2000000, cat: 'income' }),
    asg('2026-11', 'c-courses', 300000), asg('2026-11', 'c-house', 581731),
    tx('t1', { date: '2026-11-03', amt: -50000, cat: 'c-courses' }),
    tx('t2', { date: '2026-11-04', amt: -18900, cat: null }), // uncategorised comes out of Ready to Assign
  ]);
  const r = C.compute(S, '2026-11', '2026-11-28');
  assert.equal(r.rta, 2000000 - 300000 - 581731 - 18900);
  assert.equal(r.cats.get('c-courses').available, 250000);
  const cash = [...r.balances.values()].reduce((a, b) => a + b, 0);
  const avail = [...r.cats.values()].reduce((a, c) => a + c.available, 0);
  assert.equal(cash, r.rta + avail);
});

test('rollover carries positive and negative balances', () => {
  const S = state([...base(), asg('2026-10', 'c-gasoil', 120000), tx('f', { date: '2026-10-20', amt: -150000, cat: 'c-gasoil' })]);
  const r = C.compute(S, '2026-11', '2026-11-02');
  assert.equal(r.cats.get('c-gasoil').carry, -30000);
  // refill target: 1 200 available → needs 1 200 + the 300 overspent
  assert.equal(r.cats.get('c-gasoil').need, 150000);
});

test('targets: monthly, refill, by date', () => {
  assert.equal(C.targetNeed({ target: { type: 'monthly', amt: 1000 } }, '2026-11', 5000, 400), 600);
  assert.equal(C.targetNeed({ target: { type: 'refill', amt: 3000 } }, '2026-11', 1000, 500), 1500);
  // 12 000 by 2027-06, 3 000 saved → 9 000 over 8 months (Nov..Jun) = 1 125/month
  assert.equal(C.targetNeed({ target: { type: 'date', amt: 1200000, by: '2027-06' } }, '2026-11', 300000, 0), 112500);
  assert.equal(C.targetNeed({ target: { type: 'date', amt: 1200000, by: '2026-10' } }, '2026-11', 0, 0), 0);
});

test('fill targets stops at zero, top to bottom', () => {
  const S = state([...base(), tx('i', { date: '2026-11-01', amt: 600000, cat: 'income' })]);
  const { plan, total, left } = C.fillPlan(S, '2026-11');
  assert.equal(total, 600000); assert.equal(left, 0);
  assert.equal(plan[0].cat, 'c-decouvert'); assert.equal(plan[0].add, 500000); // Dettes group first
  assert.equal(plan[1].cat, 'c-thermomix');
});

test('auto-debits: due once, on their day, never twice', () => {
  const items = base(); const house = items.find(i => i.id === 'c-house');
  house.d.auto = { day: 5, amt: 581731, acct: 'a-main', from: '2026-10' };
  const S = state(items);
  const due = C.dueAutoTx(S, '2026-11-04');
  assert.deepEqual(due.map(d => d.id), ['auto-c-house-2026-10']); // November's is on the 5th
  assert.equal(due[0].d.amt, -581731);
  assert.equal(C.dueAutoTx(S, '2026-11-05').length, 2);
  assert.equal(C.dueAutoTx(S, '2026-11-05', new Set(['auto-c-house-2026-10', 'auto-c-house-2026-11'])).length, 0);
});

test('bank SMS parsing', () => {
  assert.deepEqual(C.parseBankText('Paiement par carte de 1 250,00 MAD chez MARJANE HAY RIAD le 28/11'), { amt: -125000, payee: 'MARJANE HAY RIAD' });
  assert.equal(C.parseBankText('Votre compte a été crédité de 12.000,00 DH (virement reçu)').amt, 1200000);
  assert.equal(C.parseBankText('Bonjour, pas de montant ici'), null);
});

test('payee memory matches bank names', () => {
  const S = state([...base(), tx('m', { date: '2026-11-01', amt: -30000, cat: 'c-courses', payee: 'Marjane' })]);
  assert.equal(C.guessCategory(S, 'MARJANE HAY RIAD'), 'c-courses');
  assert.equal(C.guessCategory(S, 'Pharmacie'), null);
});

test('members only see shared envelopes and their own entries', () => {
  const me = { id: 'u2', role: 'member' }, shared = id => id === 'c-courses';
  assert.equal(C.canSeeItem('cat', { shared: true }, me, shared), true);
  assert.equal(C.canSeeItem('cat', { shared: false }, me, shared), false);
  assert.equal(C.canSeeItem('tx', { cat: 'income', by: 'u1' }, me, shared), false);
  assert.equal(C.canSeeItem('tx', { cat: 'c-house', by: 'u2' }, me, shared), true);
  assert.equal(C.canSeeItem('assign', { cat: 'c-house' }, me, shared), false);
});

test('private budgets: owner only, even for the admin', () => {
  const admin = { id: 'u1', role: 'admin' }, wife = { id: 'u2', role: 'member' }, none = () => false;
  const priv = { name: 'Vêtements', owner: 'u2' };
  assert.equal(C.canSeeItem('cat', priv, wife, none), true);
  assert.equal(C.canSeeItem('cat', priv, admin, none), false);
  assert.equal(C.canSeeItem('tx', { amt: -100, cat: 'x', owner: 'u2', by: 'u2' }, admin, none), false);
});

test('each budget computes on its own', () => {
  const S = state([...base(), ...C.seedPersonal('u2'),
    tx('fam', { date: '2026-12-01', amt: 2000000, cat: 'income' }),
    tx('her', { date: '2026-12-01', amt: 500000, cat: 'income', acct: 'p-u2-compte', owner: 'u2' }),
    { k: 'assign', id: '2026-12|p-u2-vet', d: { ym: '2026-12', cat: 'p-u2-vet', amt: 100000, owner: 'u2' } }]);
  assert.equal(C.compute(C.scopeState(S, ''), '2026-12').rta, 2000000);
  const mine = C.compute(C.scopeState(S, 'u2'), '2026-12');
  assert.equal(mine.rta, 400000);
  assert.equal(mine.cats.get('p-u2-vet').available, 100000);
  assert.equal(mine.cats.has('c-house'), false);
  assert.ok(C.seedPersonal('u2').every(i => i.d.owner === 'u2'));
});

test('trips: adjusted daily budget, spread costs, summary', () => {
  const trip = { start: '2027-07-01', end: '2027-07-05', budget: 500000, members: ['u1', 'u2'] }; // 5 000 for 5 days
  const e = (date, amt, extra = {}) => ({ date, amt, cat: 'repas', by: 'u1', ...extra });
  const exps = [e('2027-06-10', 100000, { cat: 'logement', whole: 1 }), // hotel booked before: comes off the pool
    e('2027-07-01', 120000), e('2027-07-02', 40000, { by: 'u2' })];
  const r = C.tripSummary(trip, exps, '2027-07-02');
  assert.equal(r.status, 'live'); assert.equal(r.dayIndex, 1);
  assert.equal(r.pool, 400000); assert.equal(r.perDayPlanned, 80000);
  assert.equal(r.days[0].allowance, 80000); assert.equal(r.days[0].left, -40000);
  assert.equal(r.days[1].allowance, 70000);            // (4 000 − 1 200) / 4: day 1 overspent, the rest adjusts
  assert.equal(r.today.left, 30000);
  assert.equal(r.tomorrow, 80000);                     // (4 000 − 1 600) / 3
  assert.equal(r.days[4].allowance, 80000);             // every future day shows the same even share
  assert.equal(r.left, 240000);
  assert.deepEqual(r.byWho, [['u1', 220000], ['u2', 40000]]);
  assert.equal(C.tripSummary(trip, [], '2027-06-28').startsIn, 3);
  assert.equal(C.tripSummary(trip, exps, '2027-08-01').status, 'done');
  const me = { id: 'u3', role: 'admin' };
  assert.equal(C.canSeeItem('trip', trip, me, () => false), false);
  assert.equal(C.canSeeItem('texp', { trip: 't1' }, { id: 'u2' }, () => false, () => ['u1', 'u2']), true);
});
