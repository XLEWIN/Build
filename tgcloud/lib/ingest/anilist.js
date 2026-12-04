// PHASE 5 — AniList pacing. Pure; no timers; `st` persists next_allowed_at/fails/lastPage (B10). 
// Honest: one HTTP attempt per call; retry across invocations via ingest_state cursor. No sleeping inside tgcloud.
// 429 honor Retry-After; 5xx/network bounded max retries + exponential cap ~30s; no silent; pageInfo.lastPage + 400 page>lastPage graceful.
export const MIN_GAP_MS = 2200;
const MAX_RETRIES = 6;

export async function anilistCall(doFetch, query, variables, st, now = Date.now) {
  if ((st.fails || 0) >= MAX_RETRIES) return { ok: false, reason: 'max_retries', fails: st.fails, next_allowed_at: st.next_allowed_at ?? null };
  if (now() < (st.next_allowed_at || 0)) return { ok: false, reason: 'cooldown', wait_ms: (st.next_allowed_at || 0) - now() };
  let res;
  try { res = await doFetch('https://graphql.anilist.co', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query, variables }) }); }
  catch (e) { st.fails = (st.fails || 0) + 1; const w = Math.min(30000, 2000 * 2 ** st.fails); st.next_allowed_at = now() + w; return { ok: false, reason: 'server', wait_ms: w, error: String(e?.message || e) }; }
  if (res.status === 429) {
    const ra = Number(res.headers?.get?.('retry-after') ?? res.headers?.get?.('Retry-After')) || 60;
    st.next_allowed_at = now() + (ra + 2) * 1000; st.fails = (st.fails || 0) + 1;
    return { ok: false, reason: 'rate_limited', wait_ms: (ra + 2) * 1000, next_allowed_at: st.next_allowed_at };
  }
  if (res.status >= 500) { st.fails = (st.fails || 0) + 1; const w = Math.min(30000, 2000 * 2 ** st.fails); st.next_allowed_at = now() + w; return { ok: false, reason: 'server', wait_ms: w }; }
  if (res.status === 400) { return { ok: false, reason: 'client_error', status: 400, permanent: true }; }   // caller treats page>lastPage as graceful end-of-data
  if (!res.ok) return { ok: false, reason: 'client_error', status: res.status, permanent: true };
  st.fails = 0; st.next_allowed_at = now() + MIN_GAP_MS;
  const rem = Number(res.headers?.get?.('x-ratelimit-remaining'));
  if (Number.isFinite(rem) && rem <= 5) st.next_allowed_at += 10000;
  let body; try { body = await res.json(); } catch (e) { st.fails = (st.fails || 0) + 1; return { ok: false, reason: 'bad_json', error: String(e?.message || e) }; }
  if (body?.errors?.length) return { ok: false, reason: 'graphql_error', errors: body.errors };
  const lastPage = body?.data?.Page?.pageInfo?.lastPage;
  if (Number.isInteger(lastPage)) st.lastPage = lastPage;
  return { ok: true, data: body?.data ?? null };
}
