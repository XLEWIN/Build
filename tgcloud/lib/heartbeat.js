// PHASE 7 Path B — persisted 3-wakeups-per-turn heartbeat. Pure; HMAC; NO 1-2s polling (Telegram limits); no setTimeout here.
// External scheduler (CF Durable Object alarm / delayed queue / CLI cron) calls a SECOND bot to post signed `t|...`.
// handler = handlers/channel_post.js. Secret in env (never printed). Chat id verified.
const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

export async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(data)));
  return toHex(sig);
}
export async function verify(secret, data, sig) {
  const a = await hmac(secret, data), b = String(sig || '');
  if (a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);   // timing-safe
  return diff === 0;
}

// produce exactly 3 wake-ups per turn: warn10 (deadline-10), warn5 (deadline-5), lock (deadline-3 = freeze instant).
export async function scheduleWakeups(secret, { matchId, turnId, deadline, now }) {
  const out = [];
  for (const [kind, offset] of [['warn10', 10], ['warn5', 5], ['lock', 3]]) {
    const at = Math.max(now, deadline - offset); if (at < now) continue;
    const data = `${matchId}|${turnId}|${kind}`;
    out.push({ kind, at, data, sig: await hmac(secret, data), text: `t|${data}|${await hmac(secret, data)}` });
  }
  return out;
}

export function parseHeartbeat(text) {
  const parts = String(text || '').split('|'); if (parts.length !== 5 || parts[0] !== 't') return null;
  return { matchId: parts[1], turnId: parts[2], kind: parts[3], sig: parts[4] };
}
