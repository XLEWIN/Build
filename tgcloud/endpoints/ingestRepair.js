// PHASE 5 — one-time admin data repair BEFORE the unique index migration: remove duplicate character_anime links only; prune cache.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { requireAdmin } from '../lib/auth.js';
export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  const d = await db.run(sql`DELETE FROM character_anime WHERE id NOT IN (SELECT MIN(id) FROM character_anime GROUP BY character_raw_id, anime_id)`);
  const p = await db.run(sql`DELETE FROM raw_source_cache WHERE id NOT IN (SELECT id FROM raw_source_cache ORDER BY fetched_at DESC LIMIT 200)`);
  return { ok: true, duplicate_links_removed: d.rowsAffected ?? 0, cache_rows_pruned: p.rowsAffected ?? 0 };
}
