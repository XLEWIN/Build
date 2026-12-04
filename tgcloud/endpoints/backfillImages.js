// Core image fix: copy provider image_url into the ACTIVE playable pool. /build reads playable_characters only; no live API call.
// `npx tgcloud run endpoints/backfillImages '{}'`. Admin (CLI token holder / ADMIN_IDS). No secrets. Single statements.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { requireAdmin } from '../lib/auth.js';

async function tableExists(name) { try { return !!(await db.get(sql`SELECT name FROM sqlite_master WHERE type='table' AND name=${name}`)); } catch { return false; } }

export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  const stats = { from_raw: 0, from_characters: 0 };
  // character_raw.image_url (AniList `image{large}` already ingested by Phase 5) keyed by provider id, then source id, then name.
  if (await tableExists('character_raw')) {
    const r1 = await db.run(sql`UPDATE playable_characters SET image_url = COALESCE(NULLIF(playable_characters.image_url,''), (
        SELECT cr.image_url FROM character_raw cr WHERE cr.anilist_id IS NOT NULL AND cr.anilist_id=playable_characters.anilist_id AND cr.image_url IS NOT NULL AND cr.image_url!='' LIMIT 1))
      WHERE (image_url IS NULL OR image_url='') AND anilist_id IS NOT NULL`);
    stats.from_raw += r1.rowsAffected ?? 0;
    const r2 = await db.run(sql`UPDATE playable_characters SET image_url = COALESCE(NULLIF(playable_characters.image_url,''), (
        SELECT cr.image_url FROM character_raw cr WHERE cr.name_norm=playable_characters.name_norm AND cr.image_url IS NOT NULL AND cr.image_url!='' LIMIT 1))
      WHERE (image_url IS NULL OR image_url='')`);
    stats.from_raw += r2.rowsAffected ?? 0;
  }
  if (await tableExists('characters')) {
    const r = await db.run(sql`UPDATE playable_characters SET image_url = COALESCE(NULLIF(playable_characters.image_url,''), (
        SELECT c.image_url FROM characters c WHERE c.anilist_id IS NOT NULL AND c.anilist_id=playable_characters.anilist_id AND c.image_url IS NOT NULL AND c.image_url!='' LIMIT 1))
      WHERE (image_url IS NULL OR image_url='') AND anilist_id IS NOT NULL`);
    stats.from_characters += r.rowsAffected ?? 0;
  }
  const counts = await db.get(sql`SELECT COUNT(*) total, SUM(CASE WHEN image_url IS NOT NULL AND image_url!='' THEN 1 ELSE 0 END) with_image, SUM(CASE WHEN telegram_file_id IS NOT NULL AND telegram_file_id!='' THEN 1 ELSE 0 END) with_file_id FROM playable_characters`);
  return { ok: true, ...stats, total: counts?.total ?? null, with_image: counts?.with_image ?? null, with_file_id: counts?.with_file_id ?? null };
}
