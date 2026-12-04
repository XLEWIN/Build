// Merge attached auction.zip anime-character seeds into BuildAnimeBot's existing `character_raw` + `playable_characters`, WITHOUT replacing seed-v1.
// Honest: bot-owned provisional; NOT official/canon/LLM-verified; source auction-seed; no invented provider ids; no secrets.
import { normName } from './normalize.js';
import { evaluateCharacter } from '../character/evaluate.js';

const clamp = (x) => Math.max(0, Math.min(100, Math.round(Number(x) || 0)));
const has3 = (c) => Number.isFinite(+c.attack) && Number.isFinite(+c.defense) && Number.isFinite(+c.speed);

// auction schema (3 stats + specialAbility + tags) -> BuildAnimeBot schema (5 ints). Transparent; mark derived; NOT canon.
export function auctionToRaw(c = {}) {
  const attack = clamp(c.attack ?? 50), defense = clamp(c.defense ?? 50), speed = clamp(c.speed ?? 50);
  const ability = typeof c.specialAbility === 'string' ? c.specialAbility : null;
  // 3-stat source -> 5 stats; derived fields are bot-owned provisional, not official; ability text kept separately.
  const abilities = clamp((attack + defense) / 2);     // no source `abilities`; deterministic midpoint, flagged
  const iq = 50;                                       // no source `iq`; conservative, flagged (not invented canon)
  return {
    anilist_id: null, mal_id: null, kitsu_id: null,
    name_norm: normName(c.name || ''), name_full: c.name ?? null, name_native: null,
    image_url: c.imageRef ?? c.image_url ?? c.image ?? null, telegram_file_id: null,
    favourites: null, description: ability, series: c.anime ?? null, anime: c.anime ?? null, form: null,
    nsfw_source: 0, injection_suspected: false, role_main: null,
    source_api: 'auction-seed', provenance: 'auction.zip; not official; needs_human_review',
    // BuildAnimeBot fields
    id: 'auction:' + (c.charCode || normName(c.name || '')), name: c.name ?? null,
    rarity: mapRarity(c.rarity), original_rarity_label: c.rarity ?? null,
    strength: attack, speed, durability: defense, abilities, iq,
    special_ability: ability, tags: Array.isArray(c.tags) ? c.tags : [], synergy_tags: Array.isArray(c.synergyTags) ? c.synergyTags : [],
    evaluation_status: 'seed', evaluation_version: 'auction-merge-v1', ruleset_version: 'auction-merge-v1',
    not_official: true, not_canon_verified: true, not_external_llm_verified: true, needs_human_review: 1,
    raw_json: JSON.stringify(c), has3: has3(c),
  };
}
function mapRarity(r) { const x = String(r || 'COMMON').toUpperCase(); return ['COMMON','UNCOMMON','RARE','EPIC','LEGENDARY','MYTHICAL'].includes(x) ? x : 'COMMON'; }

// reuse the existing single evaluator; do NOT bypass `isPoolEligible`.
export function auctionToPlayable(c) { const raw = auctionToRaw(c); const e = evaluateCharacter(raw); return { raw, evaluated: e }; }
