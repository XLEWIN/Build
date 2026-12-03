// PHASE 6 — admin-only versioned pool publish. Reads JSON seed/evaluated rows from CLI input (no fs in isolate).
import { db } from 'sdk';
import { requireAdmin } from '../lib/auth.js';
import { publishPool } from '../lib/pool/publish.js';
export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  try { return await publishPool(db, { version: input.version, rows: input.rows, minPool: input.minPool }); }
  catch (e) { return { ok: false, reason: 'error', error: String(e?.message || e) }; }
}
