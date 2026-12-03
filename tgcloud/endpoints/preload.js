// `npx tgcloud run endpoints/preload '{}'` (+ `npx tgcloud push` + `migrate` + external scheduler / `tgcloud-cron`).
// Chunked safe-to-play rebuild. Default chunked single step; pass { full:true } to loop bounded; { chunkSize }; { rebuild }.
// No public unauthenticated; verified Mini App initData (401); no token in source. No `setTimeout`/background.
import { db } from 'sdk';
import { requireAdmin } from '../lib/auth.js';
import { preloadChunk, preloadPlayableCharacters } from '../lib/character/promote.js';
export default async function (input = {}, ctx = {}) {
  const _auth = requireAdmin(ctx); if (!_auth.ok) return { ok: false, reason: 'not_admin' };
  const chunkSize = +(input.chunkSize ?? 200);
  if (input.full) return await preloadPlayableCharacters(db, { chunkSize, rebuild: input.rebuild !== false, maxChunks: +(input.maxChunks ?? 10000) });
  return await preloadChunk(db, { chunkSize, rebuild: input.rebuild !== false, requireFrozen: input.requireFrozen !== false });
}
