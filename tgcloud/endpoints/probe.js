// PHASE 1 PROBE. `npx tgcloud run endpoints/probe '{}'`. Returns measured limits; admin via CLI. No secrets.
import { db, fetch } from 'sdk';
import { requireAdmin } from '../lib/auth.js';
import { sql } from 'sdk/db';

const ADMIN = []; // numeric ids; CLI path allowed; NOT exposed publicly

export default async function (input = {}, ctx = {}) {
  const _auth = requireAdmin(ctx); if (!_auth.ok) return { ok: false, reason: 'not_admin' };
  // admin check (B28): CLI --ctx/admin token path; block public Mini App calls to internals
  const caller = ctx?.initData?.user?.id;
  if (caller != null && !ADMIN.includes(caller)) return { ok: false, reason: 'not_admin' };

  const out = { ok: true, measured_at: new Date().toISOString(), typeof: {}, timing: {}, db: {}, fetch: {}, notes: [] };
  out.typeof = { setTimeout: typeof setTimeout, setInterval: typeof setInterval, crypto: typeof crypto, structuredClone: typeof structuredClone, performance: typeof performance, queueMicrotask: typeof queueMicrotask,
    crypto_randomUUID: typeof crypto?.randomUUID, crypto_getRandomValues: typeof crypto?.getRandomValues, crypto_subtle: typeof crypto?.subtle, process_env: typeof globalThis.process?.env };
  try { const k = await crypto.subtle.importKey('raw', new TextEncoder().encode('s'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('x')); out.crypto_hmac_sample = true; } catch (e) { out.crypto_hmac_sample = String(e?.message || e); }
  out.process_available = typeof globalThis.process !== 'undefined';
  try { out.crypto_sample = { source: 'getRandomValues', value: crypto.getRandomValues(new Uint32Array(1))[0] >>> 0 }; } catch (e) { out.crypto_sample = { source: 'unavailable', error: String(e?.message || e) }; }
  out.timing.now = () => Date.now();

  // 5M-iteration busy loop ms
  let x = 0; const t0 = Date.now(); for (let i = 0; i < 5_000_000; i++) x += i & 1; out.timing.busy_5m_ms = Date.now() - t0;

  // DB
  try { await db.run(sql`CREATE TABLE IF NOT EXISTS probe_t(a INTEGER, b TEXT)`); await db.run(sql`DELETE FROM probe_t`); } catch (e) { out.db.setup_err = String(e?.message || e); }
  // 100 sequential db.get
  const t1 = Date.now(); for (let i = 0; i < 100; i++) { try { await db.get(sql`SELECT 1 AS x`); } catch {} } out.db.seq_100_get_ms = Date.now() - t1;
  // 200-row multi-insert
  const rows = Array.from({ length: 200 }, (_, i) => ({ a: i, b: 'x' + i }));
  const t2 = Date.now(); try { await db.run(sql`INSERT INTO probe_t(a,b) SELECT value->>'a', value->>'b' FROM json_each(${JSON.stringify(rows)})`); out.db.multi_200_insert = 'json_each'; }
  catch { try { const ph = rows.map(() => '(?,?)').join(','); await db.run(`INSERT INTO probe_t(a,b) VALUES ${ph}`, rows.flatMap(r => [r.a, r.b])); out.db.multi_200_insert = 'multi-values'; } catch (e) { out.db.multi_200_insert = 'FAILED: ' + String(e?.message || e); } }
  out.db.multi_200_insert_ms = Date.now() - t2;
  // max rows per statement (binary-ish scan, bounded)
  let maxRows = 0; for (const n of [500, 1000, 2000, 5000]) { try { const r = Array.from({ length: n }, (_, i) => [i, 'y']); const ph = r.map(() => '(?,?)').join(','); await db.run(`INSERT INTO probe_t(a,b) VALUES ${ph}`, r.flat()); maxRows = n; } catch { break; } }
  out.db.approx_max_rows_per_statement = maxRows;
  // sqlite version + window function
  try { out.db.sqlite_version = (await db.get(sql`SELECT sqlite_version() v`))?.v; } catch {}
  try { await db.all(sql`SELECT 1 a, percent_rank() OVER (ORDER BY 1) p`); out.db.window_functions = true; } catch { out.db.window_functions = false; }

  // fetch RTT to AniList
  try { const f0 = Date.now(); const r = await fetch('https://graphql.anilist.co', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: '{Page(page:1,perPage:1){characters{id}}}' }) }); await r.json(); out.fetch.anilist_rtt_ms = Date.now() - f0; out.fetch.status = r.status; }
  catch (e) { out.fetch.error = String(e?.message || e); }

  out.notes.push('handler-time budget (>10s/>30s) NOT probed non-destructively; treat as unknown; keep invocations small');
  out.notes.push('cron/heartbeat channel_post probe = separate (see docs); endpoints require verified initData or CLI token');
  return out;
}
