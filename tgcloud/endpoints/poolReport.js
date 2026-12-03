// PHASE 6 — G4 readiness report. Admin-only; no PII/secrets.
import { db } from 'sdk';
import { requireAdmin } from '../lib/auth.js';
import { poolReport } from '../lib/pool/report.js';
export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  try { return await poolReport(db); }
  catch (e) { return { ok: false, reason: 'error', error: String(e?.message || e) }; }
}
