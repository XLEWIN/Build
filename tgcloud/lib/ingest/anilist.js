// PHASE 5 — AniList pacing. Pure; no timers; state `st` carries persisted `next_allowed_at`/`fails` (B10).
// Nominal 90/min; currently degraded ~30/min with a 1-minute lockout when exceeded -> local min gap 2.2s + Retry-After.
export const MIN_GAP_MS = 2200;
const LOCKOUT_MS = 60000;

export async function anilistCall(doFetch, query, variables, st, now = Date.now) {
  if (now() < (st.next_allowed_at || 0)) return { ok: false, reason: 'cooldown', wait_ms: (st.next_allowed_at || 0) - now() };
  let res;
  try { res = await doFetch('https://graphql.anilist.co', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query, variables }) }); }
  catch (e) { st.fails = (st.fails || 0) + 1; const w = Math.min(300000, 2000 * 2 ** st.fails); st.next_allowed_at = now() + w; return { ok: false, reason: 'server', wait_ms: w, error: String(e?.message || e) }; }
  if (res.status === 429) {
    const ra = Number(res.headers?.get?.('retry-after')) || 60;
    st.next_allowed_at = now() + (ra + 2) * 1000 + LOCKOUT_MS - LOCKOUT_MS;   // honor Retry-After (+2s safety)
    st.fails = (st.fails || 0) + 1;
    return { ok: false, reason: 'rate_limited', wait_ms: (ra + 2) * 1000, next_allowed_at: st.next_allowed_at };
  }
  if (res.status >= 500) { st.fails = (st.fails || 0) + 1; const w = Math.min(300000, 2000 * 2 ** st.fails); st.next_allowed_at = now() + w; return { ok: false, reason: 'server', wait_ms: w }; }
  if (!res.ok) return { ok: false, reason: 'client_error', status: res.status, permanent: true };
  st.fails = 0;
  st.next_allowed_at = now() + MIN_GAP_MS;
  const rem = Number(res.headers?.get?.('x-ratelimit-remaining'));
  if (Number.isFinite(rem) && rem <= 5) st.next_allowed_at += 10000;
  const body = await res.json();
  if (body?.errors?.length) return { ok: false, reason: 'graphql_error', errors: body.errors };
  return { ok: true, data: body?.data ?? null };
}
