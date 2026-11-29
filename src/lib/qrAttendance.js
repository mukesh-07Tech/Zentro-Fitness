import { supabase } from './supabase';
import { signQr, verifyQr, decodeQrPayload } from './qrToken';

const DEFAULT_SECRET = 'forge_fitness_qr_signing_secret_2026_default_key';

function getQrSecret() {
  return (
    (typeof window !== 'undefined' && window.FORGE_CONFIG?.QR_SIGNING_SECRET) ||
    import.meta.env?.VITE_QR_SIGNING_SECRET ||
    DEFAULT_SECRET
  );
}

export async function getTrainerQrCode(kind = 'in', rotate = false) {
  // 1. Try Supabase Edge Function first if available
  try {
    const { data, error } = await supabase.functions.invoke('qr-token', {
      body: { kind, rotate },
    });
    if (!error && data?.token) {
      return data;
    }
  } catch (_e) {
    // Edge function unavailable; proceed to database fallback
  }

  // 2. Direct database RPC fallback (authenticated trainer)
  const rpcName = rotate ? 'rotate_qr_token' : 'issue_qr_token';
  const { data, error } = await supabase.rpc(rpcName, { p_kind: kind });

  if (error) {
    throw new Error(error.message || 'Could not generate QR code.');
  }

  if (!data || !data.length) {
    throw new Error('No QR token returned by the server.');
  }

  const t = data[0];
  const secret = getQrSecret();
  const expSeconds = Math.floor(new Date(t.expires_at).getTime() / 1000);
  const payload = {
    t: t.trainer_id,
    j: t.jti,
    d: t.gym_date,
    k: t.kind,
    exp: expSeconds,
  };

  const signedToken = await signQr(payload, secret);
  // Use the clean 8-character alphanumeric code for the QR and manual entry
  const displayToken = t.code_text || signedToken;

  return {
    token: displayToken,
    code_text: t.code_text || displayToken,
    kind: t.kind,
    gym_date: t.gym_date,
    expires_at: t.expires_at,
  };
}

export async function submitAttendanceScan(token) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) throw new Error('malformed');

  // 1. Try Supabase Edge Function first if available
  try {
    const { data, error } = await supabase.functions.invoke('scan-attendance', {
      body: { token: cleanToken },
    });
    if (!error && data?.action) {
      return { data, error: null };
    }
    if (error && error.context) {
      try {
        const body = await error.context.json();
        if (body?.error) {
          const err = new Error(body.error);
          err.code = body.error;
          throw err;
        }
      } catch (inner) {
        if (inner.code) throw inner;
      }
    }
  } catch (e) {
    if (e.code) throw e;
    // Edge Function not reachable, continue to direct RPC fallback
  }

  // 2. Direct database fallback (accepts 8-char code, UUID, or signed payload)
  let scanInput = cleanToken;
  try {
    // If it is a signed JWT payload, decode jti from it
    if (cleanToken.includes('.')) {
      const p = decodeQrPayload(cleanToken);
      if (p?.j) scanInput = p.j;
    }
  } catch (_) {
    // Keep raw token string
  }

  const { data, error } = await supabase.rpc('client_scan_attendance', {
    p_token: scanInput,
  });

  if (error) {
    const err = new Error(error.message);
    err.code = error.message;
    throw err;
  }

  return { data, error: null };
}
