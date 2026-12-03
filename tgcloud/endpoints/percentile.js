// `npx tgcloud run endpoints/percentile '{}'` — percent_rank window update (one statement, bounded). Admin-only.
import { db } from 'sdk';
import { requireAdmin } from '../lib/auth.js';
import { percentileChunk } from '../lib/ingest/driver.js';
export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  return await percentileChunk(db, input);
}
