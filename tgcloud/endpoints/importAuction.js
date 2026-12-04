// Merge attached auction anime seeds into `character_raw` (+ optional `playable_characters` provisional seed). NOT active seed-v1. No live API; no secrets.
// `npx tgcloud run endpoints/importAuction '{ mergePlayable: true }'`. Admin. Additive; no drop/reset. NOT official/canon/LLM-verified.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { requireAdmin } from '../lib/auth.js';
import { auctionToRaw } from '../lib/ingest/auction.js';
import { AUCTION_SEEDS } from '../lib/ingest/auction-seeds.js';
import { evaluateCharacter } from '../lib/character/evaluate.js';

export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  let rawAdded = 0, playableAdded = 0;
  for (const c of AUCTION_SEEDS) {
    const r = auctionToRaw(c);
    // character_raw reachable provider data; provider ids NOT fabricated (null). `name_norm` + source id. No `schema` change required.
    try {
      await db.run(sql`INSERT OR IGNORE INTO character_raw(anilist_id,mal_id,kitsu_id,name_norm,name_full,name_native,image_url,favourites,description,description_hash,nsfw_source,injection_suspected,role_main,raw_json,source_api)
        VALUES (${null},${null},${null},${r.name_norm},${r.name_full},${null},${r.image_url},${null},${r.description},${null},0,0,null,${r.raw_json},'auction-seed')`);
      rawAdded++;
    } catch { /* table missing / constraint; non-fatal */ }
    if (input.mergePlayable) {
      const e = evaluateCharacter(r); const ch = e.character;
      if (ch.image_url || input.includeNoImage) {
        try {
          await db.run(sql`INSERT OR IGNORE INTO playable_characters(id,name,name_norm,anime,series,form,image_url,telegram_file_id,rarity,strength,speed,abilities,iq,durability,total,average,best_stat,flaw_stat,anilist_id,jikan_mal_id,kitsu_id,source_quality,original_rarity_label,evaluation_status,evaluation_version,nsfw_source,frozen,source_character_id,loaded_at,ruleset_version,pool_version,playable)
            VALUES (${ch.id},${ch.name},${r.name_norm},${ch.anime},${ch.series},${null},${ch.image_url},${null},${ch.rarity},${ch.stats.strength},${ch.stats.speed},${ch.stats.abilities},${ch.stats.iq},${ch.stats.durability},${ch.total},${ch.average},${ch.best_stat},${ch.flaw_stat},${null},${null},${null},${JSON.stringify({source:'auction-seed',not_official:true,needs_human_review:1,special_ability:r.special_ability})},${ch.original_rarity_label},'seed','auction-merge-v1',0,1,${ch.id},${Date.now()},'auction-merge-v1','auction-seed-v1',1)`);
          playableAdded++;
        } catch { /* table/constraint; non-fatal */ }
      }
    }
  }
  return { ok: true, auction_seeds: AUCTION_SEEDS.length, rawAdded, playableAdded, pool_version: 'auction-seed-v1', active_unchanged: true, note: 'provisional bot-owned; NOT official/canon/LLM-verified; not activated; MIN_POOL still gates /build' };
}
