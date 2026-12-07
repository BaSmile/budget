# Journal de travail / Work log

Newest entries at the bottom. One entry per work session: date, who (human or AI), what was
done, decisions, what is left. Keep entries short and factual.

---

## 2026-09-25 — Claude with BSmile — v1 (not in this repo)

First version, built in a chat: single-file PWA, then Cloudflare Pages + Pages Functions + D1,
login with PBKDF2, `SETUP_TOKEN` for the first account, optimistic sync queue. Categories from
the owner's YNAB. Superseded by v2 below (v1's code was never pushed to GitHub).

## 2026-11-28 — Claude (Opus 5.5) with BSmile — v2: two people, envelopes, automations

**Ask.** Replace YNAB; usable at home by BSmile and his wife; she must see how much is left for
groceries etc.; automations; benchmark; simple, intuitive visuals.

**Benchmark (summary).** YNAB (method, targets, loan payoff; YNAB Together shares the whole plan
with edit access — no "envelope-only" view), Goodbudget (envelopes, inspired Maman's cards),
Monarch / Honeydue (per-partner logins, shared vs private), Actual Budget (open-source zero-based,
rollover both ways — same rule adopted). Gap: no bank sync for Moroccan banks → SMS automation.

**Build.** Worker + static assets + D1; shared engine `public/core.js`; roles admin/member with
server-side filtering; invites; targets (monthly / refill / by date); ⚡ fill targets; move money /
cover overspending; accounts + reconciliation; debt tracker; auto-debits without cron; payee memory;
review inbox; `/api/quick` (Shortcuts, bank SMS parser) and `/api/board` (frigo board) with hashed
API keys; reports (spending by category, 6-month assigned vs spent, who paid, debts); pace-aware
envelope status; PWA + offline queue; export JSON/CSV, import JSON. Demo artifact with fake data:
https://claude.ai/artifact/N6Bd7Q6QWjfZyVpX8fPtrW

**Verified.** E2E 24/24 locally (setup, targets, auto-debit, invite + join, member permissions
403s, server filtering, SMS parsing, board API, review inbox, debt tracker). Screenshots at 390 px
and 1280 px, light mode.

## 2026-12-04 — Claude (Opus 5.5) with BSmile — GitHub + Cloudflare setup like frigo-board

**Done.** Repo `BaSmile/budget` created by the owner; code pushed to `main`. Aligned with
frigo-board: `wrangler.toml` (instead of `.jsonc`) with `keep_vars`, `workers_dev`, custom domain
route; deploy via **Workers Builds** (import repo, deploy command `npx wrangler deploy`).
To keep setup command-line free: D1 binding without `database_id` (automatic provisioning creates
`budget-db` on first deploy) and the Worker now creates its tables itself (`ensureSchema()` runs
`schema.sql`, bundled as text). Added `AGENTS.md`, `CLAUDE.md`, this journal, French README with
the dashboard steps, engine unit tests (`npm test`, 9 tests), `npm run check` (syntax + dry-run
bundle), `package-lock.json`, README screenshots in `docs/`.

**Verified.** `npm test` 9/9, `npm run check` OK, e2e 24/24 on a brand-new local database (no manual schema step).

**Left.** Owner: import in Workers Builds + `SETUP_TOKEN` secret, then create the admin account and
invite Maman. Confirm D1 auto-provisioning and the custom domain in production.

## 2026-12-07 — Claude (Opus 5.5) with BSmile — keep it private, off nanoushouse.com

**Ask.** Do not link the app to Nanou's House: it is only for the family.
**Done.** Removed the `budget.nanoushouse.com` custom-domain route from `wrangler.toml`; the app is
served only at `https://budget.bassim-raji.workers.dev`. README, AGENTS.md updated (rule recorded in Configuration + Decisions log).
**Left.** If the custom domain was already created by an earlier deploy, remove it in the dashboard
(Worker → Settings → Domains & Routes) — Wrangler does not delete it when the route leaves the config.

## 2026-12-07 — Claude (Opus 5.5) with BSmile — live; a private budget for Maman

**Status.** Owner deployed via Workers Builds; app live at `https://budget.bassim-raji.workers.dev`
(`/api/status` → `needsSetup: false`), so D1 automatic provisioning worked in Workers Builds.

**Ask.** His wife does not use the same categories: she must be able to change / delete them,
starting from defaults. Owner's choices (asked): **her own full budget** (own accounts, income,
Ready to Assign, categories) + the shared family envelopes; **fully private** (admin sees nothing).

**Done.** `owner` field = budget scope (`scopeState`, `ownerOf`, `seedPersonal` in `core.js`);
`canSeeItem` checks owner first (admin included); `applyOps` rewritten with budget rules
(owner-only writes, no moving items between budgets, references stay in-budget); members' private
budget seeded on first sync; quick-add picks the right budget and account; board reads the family
budget only. UI: everyone gets Accueil / (Mon) Budget / Opérations / Rapports / Réglages; a member's
home shows the family envelopes first, then "Mon budget"; the transaction sheet switches to a family
account when a family envelope is chosen; deleting a used category asks where to move its
transactions; "Réglages → Mes catégories". Demo: Maman has a sample private budget. SW cache bumped.

**Verified.** Unit 11/11, e2e 40/40 on a fresh DB (16 new checks: seeding, rename/delete, private
income, cross-budget account refused, admin can neither read nor write her items, her RTA, delete +
move, member quick-add key, board excludes private data), `npm run check` OK.

**Left.** Owner invites Maman; confirm her first login in production.

## 2026-12-07 (afternoon) — Claude (Opus 5.5) with BSmile — Voyages

**Ask.** A travel section: a trip has a name, start day, money for it; either of us can create it
and share it with the other; follow spent / left, split per day, summary of the day, how much is
left for the next day, and the end-of-trip summary. Benchmark requested.

**Benchmark.** TravelSpend, Costari, TripWallet (remaining daily budget, spread expenses over days,
shared trips for couples, multi-currency, trip summary), Trail Wallet (adjusted daily budget for the
rest of the trip; spreading hotel costs), Tricount / Splitwise (who paid, balances).

**Done.** Kinds `trip` / `texp`; `tripSummary()` (adjusted daily budget, spread costs, tomorrow,
average, most expensive day, by category, by person) with unit test; server `checkTripOp` +
member-based visibility + tombstones on unshare; UI tab **Voyages** (list with status chips, trip page
with today / tomorrow, "Pour tout le voyage", day by day, summary; trip sheet with dates, budget,
currency + rate, share toggles, live per-day preview; expense sheet with categories, who paid,
"réparti sur tout le voyage"); home shows a live trip; FAB adds a trip expense on a trip page;
demo trips (Lisbonne in progress, Chefchaouen coming). SW cache v2.2.

**Verified.** Unit 12/12, e2e 51/51 on a fresh DB (11 new trip checks, dates relative to today),
`npm run check` OK, screenshots at 390 px (no horizontal overflow).

**Left.** Owner tries it on the next trip; ideas in Next steps 6.
