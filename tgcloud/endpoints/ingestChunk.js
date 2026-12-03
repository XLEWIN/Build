// PHASE 5 — admin-only bounded ingest (ONE AniList page per invocation). No unauthenticated HTTP. No setTimeout.
import { db, fetch } from 'sdk';
import { requireAdmin } from '../lib/auth.js';
import { ingestChunk, ingestBatch, percentileChunk } from '../lib/ingest/driver.js';

export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  try {
    if (input.stage === 'percentile') return await percentileChunk(db, input);
    if (Array.isArray(input.characters)) return { ok: true, ...(await ingestBatch(db, input.characters.slice(0, 100), input)) };   // off-platform driver batch
    return await ingestChunk(db, input, { doFetch: (url, opts) => fetch(url, opts) });
  } catch (e) { return { ok: false, reason: 'error', error: String(e?.message || e) }; }
}
