// `npx tgcloud run endpoints/promoteAll`. UNIFIED -> lib.promoteAll (no duplicate path). Bounded + resumable + no silent. `publish` uses existing publishPool. No schema.
import { db } from 'sdk';
import { requireAdmin } from '../lib/auth.js';
import { promoteAll } from '../lib/character/promote-all.js';

export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  try {
    // one code path. `full===false && table` legacy still works via bounded maxChunks=1.
    if (input.full === false && input.table) {
      const maxChunks = Math.max(1, Math.min(50, +(input.maxChunks ?? 1)));
      return await promoteAll(db, { ...input, rebuild: false, includeRaw: input.table === 'character_raw', maxChunks, tables: [input.table], publish: !!input.publish });
    }
    return await promoteAll(db, input);
  } catch (e) { return { ok: false, reason: 'error', error: String(e?.message || e) }; }
}
