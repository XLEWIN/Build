// Admin: cancel EVERY ongoing match + clear ALL player locks + cancel pending challenges. No schema change; single statements; no tx.
// `npx tgcloud run endpoints/cancelAllMatches '{}'`. No secrets. Terminal status is not reactivated (apply rejects 'terminal').
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { requireAdmin } from '../lib/auth.js';

export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  // status column AND in-memory state_json.status (apply() reads state_json!). version bump invalidates stale CAS writers.
  const cancelled = await db.run(sql`UPDATE build_matches SET status='CANCELLED', version=version+1,
    state_json=CASE WHEN state_json IS NOT NULL THEN json_set(state_json,'$.status','CANCELLED') ELSE state_json END
    WHERE status IN ('SELECTING','LOCKING_IN')`);
  const cleared = await db.run(sql`DELETE FROM build_active_player`);                 // release every player lock, no TTL wait
  let challenges = null;
  try { const c = await db.run(sql`UPDATE build_challenges SET status='CANCELLED', version=version+1 WHERE status='PENDING'`); challenges = c.rowsAffected ?? null; } catch {}
  return { ok: true, cancelled_matches: cancelled.rowsAffected ?? null, locks_cleared: cleared.rowsAffected ?? null, cancelled_pending_challenges: challenges };
}
