// Signed QR payloads: base64url(JSON) + "." + base64url(HMAC-SHA256). Works in Deno, Node 18+ and browsers (Web Crypto).
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const key = (secret) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

export async function signQr(payload, secret) {
  if (!secret || secret.length < 16) throw new Error('QR signing secret is missing or too short');
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body));
  return body + '.' + b64u(sig);
}

// Throws 'malformed' | 'bad_signature' | 'expired'. payload: { t: trainerId, j: tokenId, d: gymDate, exp: epochSeconds }
export async function verifyQr(token, secret, nowMs = Date.now()) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error('malformed');
  let sig; try { sig = fromB64u(parts[1]); } catch { throw new Error('malformed'); }
  const ok = await crypto.subtle.verify('HMAC', await key(secret), sig, enc.encode(parts[0]));
  if (!ok) throw new Error('bad_signature');
  let p; try { p = JSON.parse(new TextDecoder().decode(fromB64u(parts[0]))); } catch { throw new Error('malformed'); }
  if (!(Number(p.exp) * 1000 > nowMs)) throw new Error('expired');
  return p;
}

export function decodeQrPayload(token) {
  const parts = String(token || '').split('.');
  if (parts.length === 2 && parts[0]) {
    try {
      return JSON.parse(new TextDecoder().decode(fromB64u(parts[0])));
    } catch (_) { /* ignore */ }
  }
  try {
    const parsed = JSON.parse(String(token || ''));
    if (parsed && typeof parsed === 'object') return parsed;
  } catch (_) { /* ignore */ }
  throw new Error('malformed');
}

