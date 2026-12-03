// `npx tgcloud run endpoints/counts '{}'`. NOT exposed unless called from a verified Mini App (initData 401).
import { db } from 'sdk';
import { requireAdmin } from '../lib/auth.js';
import { sql } from 'sdk/db';
import { characters, character_raw, anime, character_anime, raw_source_cache } from '../schema.js';

export default async function (input = {}, ctx = {}) {
  const _auth = requireAdmin(ctx); if (!_auth.ok) return { ok: false, reason: 'not_admin' };
  return {
    characters_scored: await db.$count(characters),
    characters_scored_non_nsfw: await db.$count(characters, sql`${characters.nsfw_source} = 0`),
    characters_frozen: await db.$count(characters, sql`${characters.frozen} = 1`),
    character_raw_total: await db.$count(character_raw),
    character_raw_nsfw_filtered: await db.$count(character_raw, sql`${character_raw.nsfw_source} = 0`),
    character_raw_nsfw_flagged: await db.$count(character_raw, sql`${character_raw.nsfw_source} = 1`),
    anime_total: await db.$count(anime),
    anime_non_adult: await db.$count(anime, sql`${anime.is_adult} = 0`),
    character_anime_links: await db.$count(character_anime),
    raw_source_cache: await db.$count(raw_source_cache),
  };
}
