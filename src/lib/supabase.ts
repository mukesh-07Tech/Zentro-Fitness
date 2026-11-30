import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Built-in production fallbacks - no Vercel environment variables required
const DEFAULT_SUPABASE_URL = 'https://mzjvwxsdjdmcdbjpyezv.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im16anZ3eHNkamRtY2RianB5ZXp2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4OTE5ODcsImV4cCI6MjExMTQ2Nzk4N30.CheDOuW5Pr5S-whCiwHcKU143rekW_-05KfrPM24DPY';

declare global {
  interface Window {
    FORGE_CONFIG?: { SUPABASE_URL?: string; SUPABASE_ANON_KEY?: string };
    ZENTRO_CONFIG?: { SUPABASE_URL?: string; SUPABASE_ANON_KEY?: string };
  }
}

const cfg = (typeof window !== 'undefined' && (window.ZENTRO_CONFIG || window.FORGE_CONFIG)) || {};
const url = cfg.SUPABASE_URL || (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_SUPABASE_URL) || DEFAULT_SUPABASE_URL;
const key = cfg.SUPABASE_ANON_KEY || (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_SUPABASE_ANON_KEY) || DEFAULT_SUPABASE_ANON_KEY;

export const configured: boolean = Boolean(url && key);
export const supabase: SupabaseClient = createClient(url || DEFAULT_SUPABASE_URL, key || DEFAULT_SUPABASE_ANON_KEY, {
  auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

// Unwrap { data, error } and throw so callers can use try/await.
export async function q<T = any>(promise: Promise<{ data: T | null; error: any }>): Promise<T> {
  const { data, error } = await promise;
  if (error) throw error;
  return data as T;
}

// Turn database/edge errors into a friendlier message.
export function niceError(e: any): string {
  const m = (e && (e.message || e.error_description)) || String(e);
  if (/training_sessions.*exclusion|session.*conflict|exclude using gist/i.test(m)) return 'That time conflicts with another scheduled session.';
  if (/feature_unavailable/i.test(m)) return 'That feature is not included in your plan.';
  if (/impact_requires_acknowledgement/i.test(m)) return 'This change removes features or exceeds limits. Review the impact and tick the acknowledgement box.';
  if (/row-level security/i.test(m)) return 'You do not have permission to do that (it may not be included in your plan, or a new trainer must complete the handover first).';
  if (/duplicate key/i.test(m)) return 'That record already exists.';
  return m;
}
