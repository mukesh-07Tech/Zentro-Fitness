-- Schedule the SaaS lifecycle (run once in the Supabase SQL editor; requires the pg_cron extension).
-- Subscription lifecycle: trial end, renewals, past due, grace period, expiry, add-on expiry, usage refresh.
select cron.schedule('forge-subscription-jobs', '*/30 * * * *', $$ select public.run_subscription_jobs(); $$);
-- Usage snapshot (storage figures feed the storage quota check)
select cron.schedule('forge-usage-refresh', '*/15 * * * *', $$ select public.refresh_all_gym_usage(); $$);
-- Check:  select * from cron.job;
-- Webhook: deploy `billing-webhook` and point the gateway at  https://<project>.functions.supabase.co/billing-webhook
--   supabase secrets set BILLING_WEBHOOK_SECRET=...   (and RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET for online checkout)
