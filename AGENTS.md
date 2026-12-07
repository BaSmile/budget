# AGENTS.md — read this first

This file lets any AI assistant (Claude, Codex, Copilot, Cursor…) or developer pick up the
Budget project without the original conversation. **Keep it current.**

## Rules for every work session (mandatory)

1. Read this file and the latest entries of [`docs/JOURNAL.md`](docs/JOURNAL.md) before changing anything.
2. At the end of every session, **append a dated entry to `docs/JOURNAL.md`** (what was done, why,
   what is left) and update the **Current status** and **Next steps** sections below if they changed.
   Commit the journal together with the code it describes.
3. Run `npm run check && npm test` before pushing. Both must pass. For anything touching the API or
   the UI flows, also run the end-to-end test (see Commands).
4. Pushing to `main` deploys to production automatically (Cloudflare Workers Builds). This is real
   money data for a family: small, safe commits; risky work goes on a branch + pull request.
5. Never commit secrets. Secrets live only in Cloudflare (Worker → Settings → Variables and Secrets).
6. **Never** change the meaning of stored data without a migration path: amounts are integer
   centimes, months are `YYYY-MM`, ids are stable. The family's data lives in D1 and must survive deploys.
7. The owner (BSmile) reads French for the product; UI text is French. Code, comments and this
   file are in English. `README.md` (setup guide for the owner) is in French.

## What the project is

A **zero-based budget** (YNAB method: every dirham gets a job) for a household of two, replacing YNAB.

- **Admin (Papa / BSmile)**: full budget — "À assigner" (Ready to Assign), categories in groups,
  monthly assignments, targets, moving money, accounts + reconciliation, transactions, reports,
  household settings.
- **Member (Maman)**: has her **own private budget** (items with `owner: <her user id>`: groups,
  categories, accounts, income, assignments, transactions, her own Ready to Assign) that she fully
  manages — rename / add / delete categories; seeded once with defaults (`seedPersonal()`).
  **Nobody else receives it, the admin included** (owner's choice, 2026-12-07: "fully private").
  She also sees the family's **shared envelopes** (`cat.shared = true`, no owner) as big cards
  (left, ≈ DH/day, pace status) and adds expenses into them (paid from a family account). She never
  receives private family categories, their assignments, or family income.
- **Voyages (trips)**: a separate pot per trip, outside the monthly budgets — name, start/end,
  money planned (`budget`), currency + optional rate to DH, `members` (shared by default, can be
  private). Either person can create one. Expenses (`texp`) by category, who paid, and an option
  "réparti sur tout le voyage" (hotel, flights). Shows today's left, tomorrow's per-day amount,
  day by day, and a summary (average/day, most expensive day, by category, by person).
- **Automations**: auto-debits per category, "⚡ Remplir les objectifs" (one-tap funding),
  payee memory (payee → last category), pace-aware envelope status, review inbox for anything added
  through the API, quick-add API for iPhone Shortcuts / bank SMS, read-only board API for the
  frigo-board project.

Visual style: calm, rounded, green (`#2f6f5e`) on warm off-white; light and dark mode; mobile first
(bottom tabs) and desktop (side rail). French everywhere in the UI.

## Architecture

```
Browsers / installed PWA ──► Cloudflare Worker "budget" (src/worker.js) ──► D1 "budget-db"
                              static files from public/ (assets binding),
                              Worker runs first only for /api/*
```

- **One engine, two places**: `public/core.js` is imported by the browser (`app.js`) **and** the
  Worker. All budget maths live there and are unit-tested (`tests/core.test.mjs`).
  - `available(cat, month) = Σ assigned − Σ spent` over every month ≤ that month (rollover both ways).
  - `Ready to Assign = income + uncategorised activity − Σ all assignments` (global, not per month).
  - Invariant: **cash in accounts = Ready to Assign + Σ available** (tested).
  - Targets (`targetNeed`): `monthly` (set aside X), `refill` (have X available), `date` (X by month `by`).
  - `fillPlan`: covers overspending first, then each target in group/category order until RTA = 0.
- **Budgets (scopes)**: items without `owner` = family budget; `owner: userId` = that person's
  private budget. `scopeState(S, owner)` filters a state to one budget; every `compute()` /
  `fillPlan()` runs on one budget (client: `P()` = the budget this user manages, `F()` = family).
  Server rules (`applyOps`): an item never changes budget; only the owner writes a private item;
  references (cat→group, assign→cat, tx→cat/acct/to) must stay in the same budget; in the family
  budget a member may only add/edit expenses in shared envelopes. A transaction whose category
  moves it to the other budget is re-created there (`saveTxOps` in `app.js`). `/api/board` only
  ever reads the family budget. Members get their private budget on first `/api/state`
  (`ensurePersonalBudget`, flag item `settings/p-<uid>-seeded`).
- **Trips** (`trip`, `texp` kinds): outside the budget scopes, no `owner`. Visibility = `trip.members`
  (server `canSeeItem` with a `tripMembers` lookup; non-members get tombstones so an unshared trip
  disappears). `checkTripOp` in `worker.js` validates: only members write a trip or its expenses;
  members are household users and always include the writer; `amt` > 0 integer centimes of the trip
  currency. Maths in `core.js → tripSummary()`: pool = budget − spread expenses (`whole` or dated
  outside the trip); lived days get an **adjusted daily budget** `(pool − spent before) / days left`
  (Trail Wallet's "adjusted budget"); all future days share `(pool − spent so far) / future days`
  evenly (= "Demain"). Trips never touch the monthly budgets (no link to categories/accounts).
- **Storage**: every object is one JSON row in `items (hid, kind, id, data, del, rev, by)`.
  Kinds: `group`, `cat`, `account`, `assign` (id `YYYY-MM|catId`), `tx`, `settings`, `trip`, `texp`.
  Each write batch bumps `households.rev` inside one D1 batch (transaction). Devices pull
  `GET /api/state?since=<rev>` every 15 s / on focus and write `POST /api/ops` with `{k, id, d}`
  (`d: null` = soft delete). Last write wins per item.
- **Schema**: `schema.sql` is bundled as text and run by `ensureSchema()` on the first API request
  of each Worker instance (all statements `IF NOT EXISTS`). For a future schema change, add new
  `IF NOT EXISTS` statements or an `ALTER TABLE` guarded by a version row — never edit existing tables in place.
- **D1 provisioning**: `wrangler.toml` has no `database_id`; Wrangler's automatic provisioning
  creates `budget-db` on the first deploy and reuses it afterwards. If that ever fails in Workers
  Builds, create the DB in the dashboard and add its `database_id` (README "Si ça coince").
- **Auth**: users table with PBKDF2-SHA256 (100k iterations, per-user salt); session cookie `sid`
  (HttpOnly, Secure, SameSite=Strict, 60 days; only its SHA-256 is stored); POSTs require header
  `x-budget: 1` (CSRF); login/setup/join rate-limited (10 / 15 min / IP, table `attempts`).
  First account: `POST /api/setup` with the `SETUP_TOKEN` secret; locked once any user exists.
  Others join with an invite code (`/api/invite`, 7 days, single use, stored hashed).
- **API keys** (`bt_` + 40 hex, stored hashed, table `tokens`), scope `quick` or `board`, acting as a user:
  - `POST /api/quick` `{amount|text, payee?, category?, account?, memo?, date?, income?}` →
    creates a tx with `review: 1`; `text` is parsed by `parseBankText` (Moroccan bank SMS).
  - `GET /api/board[?all=1]` → month summary for the frigo board (CORS `*`).
- **Auto-debits**: `cat.auto = {day, amt, acct, payee, from}`; materialised on every
  `/api/state` and `/api/board` call with deterministic ids `auto-<cat>-<YYYY-MM>`, so they are
  never duplicated and a deleted one stays deleted (soft-deleted row blocks re-creation). No cron needed.
- **Offline**: the browser caches state + a queue of pending ops in localStorage; the service
  worker (`public/sw.js`) caches the app shell (network first), never `/api`.
- **Timezone**: `Africa/Casablanca` (`core.js → TZ`). Currency DH (MAD).
- **Demo build**: `tests/build-demo.py` bundles the app into one HTML file with a fake in-browser
  backend (`window.BUDGET_DEMO`, `Demo` object in `app.js`) — used for the shareable demo artifact
  and the README screenshots. The demo applies the same permission rules client-side.

## Files

| Path | Role |
|---|---|
| `public/core.js` | Budget engine, dates/money helpers, targets, fill plan, auto-debits, SMS parser, visibility rules, seed categories |
| `public/app.js` | The whole UI (vanilla JS module): views Accueil / Budget / Opérations / Voyages / Rapports / Réglages, sheets, sync queue, demo backend |
| `public/app.css` | Styles (CSS variables, light/dark) |
| `public/index.html`, `sw.js`, `manifest.webmanifest`, icons, `_headers` | Shell, PWA, security headers |
| `src/worker.js` | API routes, auth, permissions, schema bootstrap |
| `schema.sql` | D1 tables (idempotent) |
| `wrangler.toml` | Worker, assets, D1 binding (served on workers.dev only) |
| `tests/core.test.mjs` | Engine unit tests (`npm test`) |
| `tests/e2e.py` | End-to-end test (Playwright, Python) against `wrangler dev` — 51 checks (incl. private-budget and trip-sharing rules) |
| `tests/build-demo.py` | Builds `dist/demo.html` |
| `scripts/check.mjs` | `npm run check`: syntax check + `wrangler deploy --dry-run` bundle |
| `docs/*.png` | README screenshots (from the demo build) |
| `docs/JOURNAL.md` | Session log — append every session |

## Commands

```
npm install
npm test                 # engine unit tests (node:test)
npm run check            # syntax + dry-run bundle of the Worker
echo SETUP_TOKEN=test-setup-123 > .dev.vars
npm run dev              # http://localhost:8787 with a local D1 (tables created automatically)
python3 tests/e2e.py     # needs: pip install playwright && python3 -m playwright install chromium
sh tests/reset.sh        # wipe the local DB, then restart npm run dev
npm run demo             # dist/demo.html (single file, fake data)
npx wrangler deploy      # manual deploy (normally: push to main)
```

## Configuration

Secrets (Cloudflare dashboard only): `SETUP_TOKEN` (only needed until the first account exists).
No other configuration. `keep_vars = true` so dashboard variables survive deploys.
Repo `BaSmile/budget`. Deployed on Cloudflare Workers via Workers Builds (auto-deploy on push to
`main`), same setup as `BaSmile/frigo-board`. App URL: `https://budget.bassim-raji.workers.dev`.
**Private family app (owner's rule, 2026-12-07): never link it to Nanou's House or nanoushouse.com** —
no custom domain on that zone, no shared branding, no links from the shop.

Household defaults (seed, `seedItems()` in `core.js`), monthly amounts from the owner's YNAB:
Découvert 5 000, Crédit Thermomix 800, Maison 5 817,31, Eau/Électricité 500, Fibre 315, Crèche 2 600,
Courses (refill, amount to be set by the owner, shared), Gasoil 1 200 (refill, shared),
Téléphone 555,28, Claude 250, YouTube 110, Google 99, Spotify 60, Glovo 20, Autres abonnements 200.
"Découvert 5 000" is treated as a monthly overdraft repayment (owner did not say otherwise).

## Current status (update me)

- 2026-12-07 — **Live** at `https://budget.bassim-raji.workers.dev` (Workers Builds, D1 auto-provisioned,
  admin account created by the owner; `/api/status` → `needsSetup: false`). Same day: private budget
  per member added (unit 11/11, e2e 40/40 locally). Not yet confirmed: Maman's first login in production.
- 2026-12-07 (later) — **Voyages** added: shared/private trips with adjusted daily budget
  (unit 12/12, e2e 51/51 locally). Not yet used in production.

## Next steps

1. Owner: invite Maman, set the Courses amount; she adjusts her own categories and accounts.
2. Confirm in production: her private budget appears on first login; auto-debits appear on their day.
3. Owner: iPhone Shortcut for quick add / bank SMS automation (README). Collect real SMS samples from
   the owner's bank to harden `parseBankText` (add them as unit tests).
4. Frigo board: show shared envelopes from `/api/board` (needs a `board` key stored as a secret in frigo-board).
5. Ideas discussed, not built: weekly WhatsApp/Telegram digest (Cron Trigger), YNAB CSV import of
   history, split transactions.
6. Trips, possible next: live exchange rates, expenses in a second currency, "who owes whom"
   (not needed while the couple shares money), link a trip to a "Vacances" savings category
   (fund the trip from the monthly budget), photos on expenses.

## Decisions log (why things are the way they are)

- **Own app instead of YNAB** (owner's choice): YNAB sharing gives a partner edit access to the
  whole plan; the owner wants his wife to see only some envelopes (e.g. groceries) with very simple visuals.
- **Workers + static assets + D1** instead of Pages (v1, Sept 2026): same platform as frigo-board,
  one deploy, Workers is Cloudflare's recommended path. D1 (SQL) instead of a Durable Object: data is
  relational-ish, needs Time Travel backups, and multi-user writes are small and last-write-wins per item.
- **Generic `items` table + client-side engine**: tiny API surface, instant UI, offline queue; the
  same `core.js` runs server-side for permissions, auto-debits, quick-add and the board.
- **Server-side filtering for members**: privacy is enforced by the Worker, not just hidden in the UI.
- **Private budget per member, invisible to the admin** (2026-12-07): the owner chose "her own full budget"
  and "fully private" over (a) personal envelopes funded from the family budget and (b) making her admin.
- **Trips separate from the monthly budget** (2026-12-07): the owner asked for "money used differently"
  per trip — a pot with its own cash and currency, shared by default. Benchmark: TravelSpend /
  Costari (remaining daily budget, shared trips, multi-currency), Trail Wallet (adjusted daily
  budget, spread costs over days), Tricount / Splitwise (who paid; "who owes whom" skipped for a
  couple). Manual exchange rate instead of a rates API: no extra service, works offline.
- **Rollover of negative balances** (Actual Budget style) instead of YNAB's "overspending reduces next
  month's RTA": simpler, keeps the invariant; the UI pushes to "Couvrir" overspending.
- **No bank sync**: no aggregator covers Moroccan banks; bank SMS → iPhone Shortcut → `/api/quick` instead.
- **workers.dev address, no custom domain** (2026-12-07): the owner wants the app kept for the family only,
  not linked to his shop's domain. The first version used `budget.nanoushouse.com`; removed on 2026-12-07.
- **Self-creating schema + auto-provisioned D1**: the owner deploys from the dashboard without a command line (Windows PC).
