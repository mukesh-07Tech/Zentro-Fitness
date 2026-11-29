# FORGE FITNESS: website + gym management platform

One project, two parts that share the same design (dark charcoal, lime `#c6ff3d`, Montserrat + Barlow, the same buttons, cards and spacing):

* **Website** (`index.html`): your existing marketing site, design unchanged. Contact, enquiry and facility-tour forms now save to the database. "Login" and "Join online" links lead to the portal.
* **Portal** (`app/`, React + Vite + Supabase): separate **Admin**, **Trainer** and **Client** areas at `/app/`.

## Multi-gym SaaS (FORGE HQ)
This project now supports many gyms with plans, features, subscriptions and billing, run from FORGE HQ at `/#/hq`. **It has not yet been run against a database or in a browser.** Read `docs/PROGRESS.md` (what is done and pending) and `docs/SAAS.md` (architecture, deployment, rollback) before applying migrations 0006 to 0008. `npm run verify` runs the offline checks.

## What changed in this version
* **Profile icon (top right)** opens a menu with your details, *View profile*, *Settings* and *Sign out*. Profile and sign-out were removed from the sidebar. A bell shows unread notifications.
* **"Apply to join"** replaces "Create account". Client and trainer applications ask for **password + confirm password**.
* **Change password** now asks for the **current password first** (verified), then the new password and confirmation.
* **Email verification**: applicants verify their email with the 6-digit code (or the link). Admins see *verified / not verified* and **cannot approve an unverified email** (enforced in the database).
* **QR check-in and check-out are separate codes.** Each trainer shows a CHECK IN and a CHECK OUT code per day (full-screen view, regenerate). The code type decides the action: a check-in code can only check in, a check-out code can only check out. Admin has a *QR codes* page to invalidate codes. A forgotten check-out is flagged "missed" and no longer blocks the next day's check-in.
* **Full-screen camera scanner** (viewfinder frame, scanning line, flashlight, zoom, switch camera, "use a photo" fallback, clear permission errors). It is a scanner, not a photo camera.
* **Dropdowns with "Add new…"**: exercise categories, food categories, workout categories; "Quick add exercise" in the workout builder; "Create new food…" inside the food dropdown. A **+ Add** menu in the top bar (admin, trainer) jumps straight to the right "add" form.

### Upgrading an existing database (you already ran 0001 and 0002)
1. Put `DATABASE_URL` in `.env` (Supabase > Project Settings > Database > Connection string > URI). The helper scripts no longer contain any password.
2. `node scripts/run-migrations.cjs --status`, then `node scripts/run-migrations.cjs` (applies only `0003_email_verification_and_qr_kinds.sql`).
3. Redeploy the two changed functions: `supabase functions deploy qr-token scan-attendance`.
4. `npm run build` (or `npm run dev`). Hard-refresh the browser.
5. Optional: `node scripts/run-scenarios.cjs` runs the permission/workflow tests (they roll back).
6. **Rotate your database password** (Project Settings > Database > Reset password). The earlier helper scripts had it in plain text, and a copy of it was shared with this assistant in a zip.

### Mail setup (so verification emails arrive)
Supabase's built-in mailer is heavily rate limited. In Dashboard > Authentication:
* **Providers > Email**: turn on *Confirm email*.
* **SMTP Settings**: enable custom SMTP. With Resend: host `smtp.resend.com`, port `465`, username `resend`, password = your Resend API key, sender = an address on your verified domain.
* **Email Templates > Confirm signup**: include the code so people can type it: `Your FORGE FITNESS verification code is {{ .Token }}` (keep the `{{ .ConfirmationURL }}` link too).
* **URL Configuration**: add `https://YOUR-DOMAIN/app/` (and `http://localhost:5173/app/`) to Redirect URLs.

## What was and was not verified (please read)
This was written in a sandbox with **no internet, no Supabase and no Postgres**, so the full product has **not been run end to end**.

| Check | Result |
|---|---|
| 12 unit tests (nutrition maths, CSV export safety, QR signing/expiry/tampering): `npm test` | **Passed** |
| Every `.jsx` file parses; all local imports/exports resolve (esbuild bundle of `src/main.jsx`); static scan found no undefined identifiers | **Passed** |
| Edge Function TypeScript syntax | **Passed** (not deployed) |
| `npm install`, `vite build`, opening the app in a browser, using the camera | **Not done by me** (no internet or browser here) |
| SQL migrations against a real database | 0001/0002 were run by you; **0003 and the new QR/email logic have not been run by me** |
| `supabase/tests/scenarios.sql` (permissions, handover, QR rules, nutrition) | Written, **not run** |
| Email, WhatsApp, cron, storage, PWA install | **Not tested** (need your credentials/project) |

So: the code is complete for the scope below, but treat the first run as a bring-up session. Run the migrations first, then `scenarios.sql`, fix anything it reports, then click through each portal.

## Architecture
```
index.html            website (static, runtime-config.js supplies the Supabase URL + anon key)
app/index.html        portal entry (HashRouter, so no server rewrites needed)
src/                  React portal: pages/{auth,admin,trainer,client,shared}, components, lib
supabase/migrations   0001 core schema + RLS + business rules, 0002 workflows/storage/jobs
supabase/functions    qr-token, scan-attendance, notify-dispatch (Deno Edge Functions)
supabase/tests        scenarios.sql (permission + workflow tests)
tests/                JS unit tests (node --test)
```
Security is enforced in Postgres, not only in the UI: Row Level Security on every table, `SECURITY DEFINER` functions for sensitive actions, roles stored server-side, secrets only in Edge Function secrets.

## Setup
1. **Install**: `npm install`
2. **Supabase project**: create one at supabase.com. Install the CLI, then `supabase link --project-ref <ref>`.
3. **Database**: `supabase db push` (runs 0001 and 0002), then run `supabase/seed.sql` in the SQL editor.
4. **Auth settings** (Dashboard > Authentication): enable *Confirm email*. Under URL configuration set the Site URL to your domain and add `https://YOUR-DOMAIN/app/` and `http://localhost:5173/app/` to Redirect URLs.
5. **Frontend config**: put your project URL and **anon** key in `public/runtime-config.js` (or `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`). Never use the service-role key here.
6. **First admin** (never through public sign-up): sign up normally, verify the email, then in the SQL editor:
   ```sql
   update public.profiles set approval_status='approved' where id='<USER_UUID>';
   insert into public.user_roles(user_id, role) values ('<USER_UUID>','admin');
   ```
7. **Edge Functions**: copy `.env.example` values you need into `supabase/.env`, then
   `supabase secrets set --env-file supabase/.env` and
   `supabase functions deploy qr-token scan-attendance notify-dispatch`.
   `QR_SIGNING_SECRET` and `CRON_SECRET` are required (`openssl rand -hex 32`).
8. **Scheduled jobs** (enable the `pg_cron` and `pg_net` extensions), in the SQL editor:
   ```sql
   select cron.schedule('forge-reminders','*/5 * * * *','select public.run_due_reminders()');
   select cron.schedule('forge-daily','*/15 * * * *','select public.run_daily_jobs()');
   select cron.schedule('forge-dispatch','* * * * *',$$ select net.http_post(
     url:='https://<ref>.supabase.co/functions/v1/notify-dispatch',
     headers:='{"x-cron-secret":"<CRON_SECRET>"}'::jsonb) $$);
   ```
9. **Run**: `npm run dev`, then open `http://localhost:5173/` (website) and `http://localhost:5173/app/` (portal).
10. **Tests**: `npm test`. For the database scenarios use a local/test database: `psql "$DATABASE_URL" -f supabase/tests/scenarios.sql`.

## Email and WhatsApp
* **Email**: create a Resend account, verify your sending domain, set `RESEND_API_KEY` and `RESEND_FROM_EMAIL`.
* **WhatsApp**: set `WHATSAPP_PROVIDER` to `cloud_api` (with `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`) or `twilio` (with the three `TWILIO_*` values). Note: WhatsApp only delivers free-form text to people who messaged you in the last 24 hours. For reminders you must register approved *message templates* with your provider and adapt `sendWhatsApp()` in `notify-dispatch` to send them. Until providers are configured, deliveries stay queued (visible in Admin > Notifications) and in-app notifications still work.
* Deliveries retry up to 5 times; failures show the error and an admin can retry.

## QR attendance
Trainers see two codes on *Attendance & QR*: **CHECK IN** and **CHECK OUT**. Each is generated by the `qr-token` function, signed with `QR_SIGNING_SECRET`, tied to one trainer, one day and one type, and expires at midnight IST. Clients scan with the full-screen scanner; `scan-attendance` verifies the signature and the signed-in user, then the database checks the assignment and records server time. A check-in code cannot check out and a check-out code cannot check in; double check-ins, check-outs without a check-in, check-outs within a minute, expired and other-trainer codes are refused; admins can correct records with a logged reason. The camera needs HTTPS (or localhost). Limitation: a screenshot of the day's QR could be shared with an assigned client; add a geofence or on-site Wi-Fi check if that matters to you.

## Roles and key rules
* New accounts are always **pending**; only an admin approval grants a role. Users cannot change their own role or status (database trigger + RLS).
* A trainer sees only their assigned clients. Clients see only their own records.
* **Handover**: when a client changes trainer, the previous trainer must submit a complete report and the new trainer must acknowledge it. Until then the new trainer cannot assign workouts or meal plans, add notes or schedule sessions (enforced by `can_train()` in RLS). Admin can override with a reason (audited). All assignments are kept as history.
* **Nutrition**: nutrient = per-100g value x grams / 100. `ml` and `serving` units need a stored density or serving weight, otherwise they are refused. No food data is seeded. Custom foods are marked *unverified* ("estimated") until an admin verifies them.

## Customising
* Plans and prices: Admin > Memberships. Exercises (images/videos): Admin > Exercise library. Foods: Admin > Food database.
* The public website's own plan cards, programs and photos are in `index.html` (the `P`, `M`, `T` arrays and the `IMG` object at the top of its script).
* Brand colours and fonts are CSS variables at the top of `src/styles/forge.css`.

## Known limitations
* PDF reports contain tables and summaries; charts are shown in the portal but not drawn into PDFs.
* Existing workout plans cannot be edited exercise by exercise; archive the plan and create a new one.
* Steps are entered manually. Apple Health / Health Connect need a native app (each row stores its `source` so a sync can be added later).
* Payments are recorded by staff; there is no online payment processing.
* Tailwind is not used; the portal reuses your website's CSS so it looks identical.
* Offline support is a minimal service worker (app shell only).

## Deployment
`npm run build` produces `dist/` (website at `/`, portal at `/app/`). Host it on any static host (Netlify, Vercel, Cloudflare Pages, S3). Make sure `runtime-config.js` in `dist/` has your URL and anon key. Use HTTPS (needed for the camera and the PWA). Add your production URL to Supabase Auth redirect URLs.
