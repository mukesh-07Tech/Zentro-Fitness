# Progress: multi-gym SaaS upgrade (website only)

Legend: DONE = written and statically checked. NOT RUN = written but never executed (no Postgres, browser or Vite was available). PENDING = not done.

## Completed

### Database (migrations 0006, 0007, 0008): DONE, NOT RUN
- [x] Multi-tenancy: `gyms`, `gym_id` on 35 tables (server-derived, immutable), backfill of the existing gym as tenant 1 with validation
- [x] Tenant-scoped RLS rewrite, tenant checks inside all SECURITY DEFINER functions, storage policies scoped per gym
- [x] Closed an existing hole: internal functions were callable by any signed-in user
- [x] Platform staff (owner, finance, support, analyst) with a permission matrix enforced by the database
- [x] Plans, features (47 seeded from real modules), limits (explicit unlimited), add-ons, overrides, gym custom limits
- [x] Central entitlement service (`gym_has_feature`) plus 28 restrictive RLS feature gates and RPC checks
- [x] Subscriptions with all 9 statuses, append-only history, lifecycle job (trial, renewal, past due, grace, expiry)
- [x] Upgrade/downgrade with impact preview, acknowledgement, configurable proration and effective dates
- [x] Invoices, verified-only revenue, refunds as records, webhook idempotency, billing summary
- [x] Onboarding: applications, approval, HQ-issued invites, gym codes on sign-up
- [x] Support tickets, announcements (targeted, scheduled), audit logging, login events
- [x] Usage monitoring with configurable thresholds
- [x] Generated rollback script (`supabase/rollback/0006_0008_down.sql`)

### Backend extras: DONE, NOT RUN
- [x] `billing-webhook` (HMAC-verified, Razorpay format) and `billing-checkout` Edge Functions
- [x] `provision-platform-owner.cjs`, `cron_saas.sql`, scenario runner that now fails loudly

### Website: DONE, NOT BUILT OR OPENED IN A BROWSER
- [x] Shared permission service (`entitlements.js`, `TenantContext`) with realtime refresh
- [x] Feature-gated sidebar, direct-URL guards with upgrade notice, dashboard widgets, client tabs, report tabs, export buttons
- [x] FORGE HQ, 14 pages: dashboard, gyms and gym detail, applications, users, plans and pricing (cards, editor, compare), features, add-ons, subscriptions and requests, payments and revenue, analytics, support, announcements, audit, settings
- [x] Gym admin: Subscription page, Support page, announcements panel
- [x] Public pricing page, gym-owner sign-up, gym setup (apply or invite), gym code on member sign-up, suspended-gym screen
- [x] Existing branding and tokens reused; one added error color reuses the existing one

### Verification that did run
- [x] SQL linter, 0 errors (checked it fails on injected defects)
- [x] JSX checker over 77 files, 0 errors (same self-test)
- [x] 31 unit tests pass, including cross-layer feature-key consistency (mutation-tested)
- [x] 135-check SaaS scenario suite written

### Docs: DONE
- [x] `docs/SAAS.md` (architecture, deployment, limitations), this file

## Pending (needs you or a real environment)

### Must do before any use
- [ ] Rotate your database password (a real `.env` was in the zip you shared)
- [ ] Back up the database, then apply 0006 to 0008 to a COPY and fix any first-run SQL errors
- [ ] Run `node scripts/run-scenarios.cjs` (both suites) on a test database
- [ ] `npm run build`, open every HQ and gym screen, fix runtime and layout issues
- [ ] Sign in as an existing admin, trainer and client to confirm nothing regressed
- [ ] Provision the first Platform Owner with the script

### Decisions only you can make
- [ ] Replace the placeholder plan prices and limits (INR 999 / 2,499 / 4,999 / 9,999)
- [ ] Set your real tax rate (ships as 0), currency, trial and grace days, proration policy, payment instructions
- [ ] Choose the gateway; configure webhook secret and keys (Razorpay format is what is written)
- [ ] Decide when the existing gym leaves its complimentary Enterprise plan

### Not built
- [ ] Gates for `nutrition.calories` and `nutrition.macros` (catalog entries only; the app has no separable feature)
- [ ] A gym enquiries page (the table is gated; no page exists)
- [ ] Hard locks (not just hidden UI) for: advanced widgets, business analytics, attendance analytics, basic and advanced reports
- [ ] Browser, responsive and accessibility testing; Vite production build check
- [ ] Mobile app (explicitly out of scope; the permission helpers are reusable)
- [ ] Actual money movement for refunds (records only), card-data handling (none, by design)
- [ ] Platform two-factor login, custom domains and branding per gym
