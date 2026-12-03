// `npx tgcloud run endpoints/promoteAll`. CHUNKED rebuild -> `playable_characters`. `full===false&&table` one chunk; else loop `promoteSourceChunk`. No silent 500.
import { db } from 'sdk';
import { requireAdmin } from '../lib/auth.js';
import { sql } from 'sdk/db';
import { promoteSourceChunk } from '../lib/character/promote-all.js';

export default async function (input = {}, ctx = {}) {
  const _auth = requireAdmin(ctx); if (!_auth.ok) return { ok: false, reason: 'not_admin' };
  try { return await impl(input); } catch (e) { return { ok: false, reason: 'error', error: String(e?.message || e) }; }
}

async function impl(input = {}) {
  const chunkSize = +(input.chunkSize ?? 200);
  // one chunk
  if (input.full === false && input.table) return await promoteSourceChunk(db, input.table, { chunkSize });
  // chunked loop over given tables (default both); bounded; NOT one giant invocation
  const tables = input.tables || ['characters', 'character_raw'];
  const maxChunks = +(input.maxChunks ?? 100000);
  let totalPromoted = 0, totalRejected = 0, chunks = 0; const perSource = {};
  for (const table of tables) {
    try { const ex = await db.get(sql`SELECT name FROM sqlite_master WHERE type='table' AND name=${table}`); if (!ex) continue; } catch {}
    let done = false;
    while (!done && chunks < maxChunks) { const r = await promoteSourceChunk(db, table, { chunkSize }); totalPromoted += r.promoted; totalRejected += r.rejected; chunks++; done = r.done; }
    perSource[table] = { done };
  }
  return { ok: true, chunks, totalPromoted, totalRejected, sources: tables, perSource, done: true };
}
