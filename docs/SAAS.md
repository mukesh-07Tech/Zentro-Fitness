# FORGE FITNESS multi-gym SaaS: technical documentation

FORGE FITNESS is now one website and one database serving many independent gyms. A new top-level role, the **Platform Owner**, runs the business from **FORGE HQ** (`/#/hq`). The original gym became the first tenant and keeps every account, record and login.

Scope: the website and database only. No mobile code was touched. The permission helpers in `src/lib/entitlements.js` use no React and no Supabase, so a future mobile client can reuse them.

---

## 1. Verification status (read this first)

This was built in a sandbox with **no Postgres, no network and no ability to run Vite**. So:

| Layer | Status |
| --- | --- |
| SQL migrations 0006 to 0008 | **Written and statically linted. Never executed against a database.** `npm run lint:sql` checks balanced quoting, that every called function/table exists, and that every GRANT matches a real signature. It is not a SQL parser. Expect to fix small errors on the first real run. |
| `supabase/tests/saas_scenarios.sql` (135 checks) | **Written, never run.** Run it with `node scripts/run-scenarios.cjs` against a TEST database. |
| Rollback script | **Generated, never run.** |
| Frontend | **Parsed and import-checked with Babel** (`npm run check:jsx`: syntax, imports resolve, named imports exist, no undefined identifiers). **Never built with Vite and never opened in a browser.** Visual layout, responsiveness and runtime behaviour are unverified. |
| Unit tests | `npm test`: **31 pass** (12 existing, 12 on the entitlement helpers, 7 that cross-check feature keys between the frontend, RLS gates, RPC checks and the seeded catalog). These are real, but they cover pure logic and consistency, not the database or the UI. |
| Edge Functions `billing-webhook`, `billing-checkout` | Written. Never run, never tested against a payment gateway. |

`npm run verify` runs the lint, the JSX check and the unit tests.

**Do these before trusting any of it:** take a backup, apply the migrations to a copy of your database, run both scenario suites, open every HQ screen, and sign in as an existing admin, trainer and client.

---

## 2. Architecture

### 2.1 Tenancy (migration 0006)
* `gyms` holds tenants. The existing gym is created as `forge-fitness` and **every existing row is backfilled to it**. The migration aborts (and rolls back, since it runs in one transaction) if any row is left without a gym or disagrees with its owner's gym.
* 35 tables gain `gym_id`. The value is **derived on the server** by a `BEFORE INSERT` trigger (from the related client/trainer profile, or the caller's own gym), never read from the request. A second trigger forbids moving a row to another gym.
* Every policy that said `is_admin()` now says `admin_in(gym_id)`: a gym admin only touches rows of their own gym. `is_approved()` and `my_role()` also require the gym to be **active**, so suspending a gym cuts off all its users at once.
* Names are unique per gym (`membership_plans`, `exercise_categories`).
* Storage objects are scoped to a gym through the rows that reference them (exercise/food media) or the owning user/assignment folder (avatars, reports, handover files).
* **Pre-existing security gap closed:** Supabase grants `EXECUTE` on every new function to `authenticated` by default, and the earlier migrations only revoked from `anon`. Internal functions (`_notify`, `_audit`, `_complete_handover`, `scan_attendance`, `run_daily_jobs`) were callable by any signed-in user. 0006 revokes from `authenticated` too, grants back only what the app calls, and sets default privileges so future functions start locked.

### 2.2 Roles
* **Platform staff** live in `platform_users` (`owner`, `finance`, `support`, `analyst`), never in `user_roles`. What each role may read or change is the table `platform_role_permissions`, enforced by `platform_can(area, write)` inside every HQ function and policy.
* The first Owner is created only by `node scripts/provision-platform-owner.cjs <email>` (needs `DATABASE_URL`). Later staff are granted by an Owner in HQ > Platform settings > Staff. An account that belongs to a gym cannot be staff. The last active Owner cannot be demoted.
* Public sign-up can never create staff. Sign-ups send `gym_slug` (a gym code). A gym-owner sign-up creates an account with **no gym and no role**; it gains a gym only through an approved application or a redeemed invite.

### 2.3 Entitlements: one place decides (migration 0007)
For gym `g` and feature `k`:

1. Gym not active, or feature switched off platform-wide: **denied** (nothing overrides this).
2. Feature is **core**: allowed.
3. An active, unrevoked **gym override** (newest wins): its value (enabled or disabled).
4. Subscription is in an entitled status **and** (the plan enables it **or** an active, unexpired add-on provides it): allowed.
5. Otherwise denied.

Entitled statuses are a setting: `trial, active, past_due, grace_period, payment_failed`. `pending_payment, expired, suspended, cancelled` keep **core features only**, and never lose data.

`gym_has_feature()` is the single source of truth; `gym_effective_features()`, `my_features()` and every gate call it, so the layers cannot disagree. Nothing in it names a plan (a test enforces that). "Everything in Starter" is not inferred: each plan's feature set is explicit rows, and Growth/Professional/Enterprise are seeded as supersets by data, editable in HQ.

**Enforcement layers**

* **Database (authoritative):** a *restrictive* RLS policy `fg_<table>` on 28 feature-owned tables is AND-ed with every existing policy. Without the feature a gym gets no rows and cannot write. Platform staff are exempt.
* **RPCs:** actions that bypass RLS (QR issue/scan, trainer assignment, attendance correction, reminders, reports, exports) call `_require_feature` or `gym_has_feature` themselves. The delivery trigger skips email/WhatsApp when the plan lacks them.
* **Website:** the sidebar, route guards (direct URL access shows an upgrade notice), dashboard widgets, client-detail tabs, report tabs and export buttons are hidden by feature. Route-to-feature mapping lives in one table (`ROUTE_FEATURES`), shared by the sidebar and the route guards.

**Where each feature is actually enforced**

| Enforced by RLS and UI | Enforced by RPC / trigger / storage and UI | UI only |
| --- | --- | --- |
| tracking.water, .sleep, .steps, .weight, .measurements; workouts.plans, .exercise_library, .tracking; nutrition.plans, .meals, .food_logging; attendance.history, .qr_checkin, .qr_checkout; management.calendar, .payments; clients.memberships, .history; trainers.transfer; communication.reminders; reports.daily | trainers.assignment, trainers.performance; reports.pdf_export, .csv_export (server counts the export and refuses it); communication.email, .whatsapp; workouts.media (upload policy) | dashboard.widgets_advanced, dashboard.business_analytics, clients.registration, clients.profiles, clients.progress_tracking, trainers.profiles, attendance.analytics, tracking.progress_charts, reports.basic, reports.advanced, workouts.progress_reports |

**Registered but not enforced anywhere** (the app has no separable feature for them yet): `nutrition.calories`, `nutrition.macros`. `management.enquiries` and `management.audit_history` gate the database tables, but the app has no admin page for enquiries. Features you listed that do not exist in this app (custom reports, advanced settings, staff accounts, a gym-facing announcements module) were **not invented**. `staff` as a limit resource is omitted because there is no staff role; add a row to `limit_resources` if you add one.

"UI only" items read data that other policies already protect; a determined gym user could still call those tables directly. They are hidden, not locked.

### 2.4 Limits
Fixed, explicit unlimited (a flag, never a big number), gym-level custom limits, and add-on grants (for example +100 clients). Precedence: gym override, then plan (only while entitled), then nothing (0). Seeded resources: clients, trainers, admins, storage (MB), report exports per month, email/WhatsApp notifications per month.

* Enforced on **new** additions only: a trigger on `user_roles` blocks approving a client/trainer/admin beyond the limit (the very first admin of a gym is always allowed). Downgrading below current usage freezes growth and **deletes nothing**.
* Warning thresholds (default 75/90/100 percent) are a platform setting.
* **Storage is refreshed by a job** (every 15 minutes, `supabase/cron_saas.sql`), so enforcement can lag by one interval. Exports are counted by the server before a file is generated; the file itself is still produced in the browser, so this is a quota gate, not DRM.
* Reaching one limit blocks only that kind of addition. Everything else keeps working.

### 2.5 Subscriptions and billing (migrations 0007, 0008)

Statuses: Trial, Active, Pending payment, Payment failed, Past due, Grace period, Expired, Suspended, Cancelled. Every change writes an append-only `subscription_history` row (update/delete are blocked by trigger) and an audit entry.

`run_subscription_jobs()` (cron, every 30 minutes) moves gyms through: trial end to Pending payment (or Active if the plan is free); renewal invoices and reminders N days before the period ends; unpaid period to **Past due** (still fully active) for `past_due_days`, then **Grace period** until `grace_days` more, then **Expired**; scheduled plan changes; add-on expiry; usage refresh. Defaults are 3 and 7 days; both are settings.

* **Plan changes** (`preview_plan_change`, `hq_change_plan`): the preview lists features gained/lost and limits that current usage would exceed. A change that loses features or exceeds limits is **refused unless the caller acknowledges it**. Gym admins are notified. Immediate or next-billing-cycle, per platform setting or per change.
* **Proration is a setting, not invented:** `none` (new price applies from the next invoice; the default), `prorate` (bill or credit the difference for the unused days), `full` (charge the full price now and restart the period).
* **Invoices:** gym-level discount, then unapplied credits, then tax (plan rate, else the platform rate, which ships as **0**: set yours). A zero total is marked paid at once.
* **Revenue:** only payments that are **verified and succeeded** count, net of recorded refunds. Gateway payments are verified by `billing-webhook` after an HMAC signature check, idempotently per event id, and an amount that does not match the invoice is stored unverified and never pays it. Staff can record a verified manual payment (bank/UPI) with a mandatory reference.
* **SaaS revenue is separate from gym revenue**: `saas_invoices` / `saas_payments` versus each gym's own `payments`.
* **MRR** = for each billable subscription (active, past due, grace, payment failed) in an active gym: plan price for its cycle (after plan discount and live promo) divided by months in the cycle, times (1 minus gym discount), plus active add-ons per month. Trials are excluded. ARR = MRR x 12.
* **Refunds are records** that money was returned. The system does not move money.
* An add-on is active immediately and invoiced; it is also added to every renewal invoice until cancelled or expired.
* No card data is stored or touched. The gateway integration is a Razorpay-format webhook and order creation; no SDK keys are in the frontend.

### 2.6 Onboarding
Gym owner signs up (`/register/gym`), verifies email, signs in, and either **applies** (business details, plan, cycle) or **redeems an invite code** issued by HQ ("Register gym"). Approval can be switched off in settings. Approval creates the gym, default exercise categories, the subscription (a trial, or Pending payment, per the onboarding setting), and makes the applicant the first admin. HQ can copy the original gym's exercise and *verified* food library into the new gym.

---

## 3. FORGE HQ screens

Dashboard, Gyms (+ detail with Overview, Subscription, Features, Limits, Add-ons, Users, Billing, History), Applications, Users, **Plans & pricing** (cards, filters, search, sort, create/edit/view/duplicate/archive/activate/subscribed gyms, side-by-side comparison), Features, Add-ons, Subscriptions (+ gym change requests), Payments & revenue, Analytics (plans, usage monitoring, feature adoption; date/plan/gym filters; CSV export), Support, Announcements (all / specific gyms / by plan; scheduled), Audit logs, Platform settings (billing, lifecycle, thresholds, staff, login history).

Gym admins get **Subscription** (plan, usage, included/excluded features, plan comparison, change requests, invoices, pay online or by bank/UPI) and **Support**, plus announcements on their dashboard.

Nav links appear per staff role, and the database enforces the same permissions regardless.

---

## 4. Deploying

1. **Back up:** `pg_dump "$DATABASE_URL" -Fc -f forge-before-saas.dump`. Do this on a copy first.
2. **Rotate your database password.** A real `.env` (with `DATABASE_URL` and keys) was inside the zip you shared.
3. `node scripts/run-migrations.cjs --status`, then `node scripts/run-migrations.cjs` (applies 0006, 0007, 0008; each file is one transaction).
4. `node scripts/provision-platform-owner.cjs you@example.com` (you must already have signed up; add `--confirm-email` if needed).
5. `supabase functions deploy billing-webhook billing-checkout scan-attendance`; set `BILLING_WEBHOOK_SECRET` (and `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` for online checkout). Point the gateway webhook at `.../functions/v1/billing-webhook` (events `payment.captured`, `payment.failed`; put the invoice id in the order notes as `invoice_id`, which `billing-checkout` does). Without keys, gyms see your bank/UPI instructions instead.
6. Run `supabase/cron_saas.sql` in the SQL editor.
7. Sign in, open **Platform settings** and set: tax rate, currency, trial and grace days, onboarding mode, proration policy, payment instructions.
8. **Review the seeded plans.** The four plans, their prices (INR 999 / 2,499 / 4,999 / 9,999 per month) and limits are **placeholders I chose so the system works on day one**. They are not recommendations. Edit them in Plans & pricing.
9. The existing gym is on **Enterprise** (all features, unlimited, complimentary, no end date) so nothing it uses disappears. Change its plan whenever you decide.
10. `npm run build`, and hard-refresh.

Existing members keep signing in as before. Sign-up links without a gym code still join the original gym; give other gyms a link such as `/#/register/client?gym=their-code`.

## 5. Rolling back
`supabase/rollback/0006_0008_down.sql` (regenerate with `npm run gen:rollback`) refuses to run if more than one gym exists (it would merge tenants), then removes the SaaS layer and restores the original policies, functions, view and grants from migrations 0001 to 0005. **A pre-migration backup is the dependable rollback.** Audit history is kept.

## 6. Testing
```
npm run verify                         # SQL lint, JSX check, unit tests (works offline)
node scripts/run-scenarios.cjs         # both database suites; TEST database only
node scripts/run-scenarios.cjs saas    # just the multi-gym suite
```
`saas_scenarios.sql` covers: plan creation/edit/features/limits; onboarding and invites; cross-gym isolation (including admin A acting on gym B); feature enforcement by RLS; overrides (temporary, expiry, extend, restore, global off); upgrade/downgrade with acknowledgement; limit enforcement without deleting data; renewal; gateway verification, mismatch, replay and refunds; past due, grace, expiry and recovery; add-ons and capacity add-ons; suspension; privilege escalation attempts; public pricing; usage. `scenarios.sql` (existing) covers the Admin, Trainer and Client workflows.

## 7. Known limitations and decisions
* Nothing here has run against a real database or in a browser (section 1).
* Feature enforcement is complete at the database for the 28 gated tables and the listed RPCs; the "UI only" group in 2.3 is hidden, not locked.
* A provisioning flag (`forge.provisioning`, transaction-local) lets onboarding functions attach a gym-less account to a gym. It can only be set by SQL a client cannot send through the API, but it is the one place a session setting is trusted; the review should look at it.
* The public marketing site (`index.html`) is unchanged and belongs to the first tenant; its enquiry form still lands in that gym.
* Calories and macros have no gate (2.3). Failed login attempts and IP addresses are held by Supabase Auth and are not shown in HQ.
* Per-gym custom branding, custom domains, platform-level two-factor, and the mobile app are out of scope.
