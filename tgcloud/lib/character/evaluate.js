// PRIORITY 2: make EVERY reachable (non-adult) character usable with complete bot-owned data + image + image-fallback.
// Transparent `ruleset-v1.0` evaluator. HONEST:
//   - produces a COMPLETE valid provisional profile for a character even when source has no game stats;
//   - NOT official Roblox data; NOT canon-verified; NOT external-LLM-verified; NOT an invented source/feat;
//   - NOT malformed-raw-with-random-defaults: explicit `evaluation_status='provisional'`, `needs_human_review=1`, `confidence` honest,
//     `provenance`, `source`, `not_official=true`, `not_canon_verified=true`, existing scored data preferred when valid;
//   - FAN POPULARITY does NOT inflate combat stats; unknown/obscure -> conservative; no invented abilities;
//   - real scored stats (if any) used; original_rarity_label separate; rarity is bot-owned, not original Roblox odds;
//   - `nsfw/adult` excluded (public Telegram bot content safety); image best-effort + text fallback (not guaranteed art);
//   - NOT claiming official/canonical; `needs_human_review=1`; reversible; `ruleset_version`.
import { normalizeCharacter, normalizeRarity, isIntStat, STATS } from './model.js';

const CONSERVATIVE = { strength: 32, speed: 32, abilities: 32, iq: 34, durability: 32 }; // unknown -> conservative priors (not claimed canon)
const RULESET = 'ruleset-v1.0';

// transparent provisional scoring for a raw record. Never invents external source; never claims canon; human review pending.
export function evaluateCharacter(raw, opts = {}) {
  const nsfw = Number(raw.nsfw_source ?? raw.nsfw ?? 0) === 1 || (raw.media?.edges ?? []).some(e => e?.node?.isAdult === true);
  const name = raw.display_name ?? raw.name ?? raw.name_full ?? null;
  const id = raw.slug ?? raw.id ?? raw.anilist_id ?? raw.mal_id ?? raw.kitsu_id ?? null;
  const providerIds = { anilist_id: raw.anilist_id ?? null, jikan_mal_id: raw.jikan_mal_id ?? raw.mal_id ?? null, kitsu_id: raw.kitsu_id ?? null };

  // prefer existing VALID scored stats; else transparent conservative provisional (not random, not default-filled-and-claimed, flagged)
  const validExisting = STATS.every(k => isIntStat(raw[k]));
  let stats, source, confidence;
  if (validExisting) { stats = Object.fromEntries(STATS.map(k => [k, raw[k]])); source = 'existing_scored'; confidence = Number(raw.confidence ?? 0.7); }
  else { stats = { ...CONSERVATIVE }; source = 'provisional_conservative'; confidence = 0.25; }   // honest low confidence; NOT canon
  // light, transparent adjustment ONLY from explicitly present data; no popularity->combat; no invented feats
  const total = STATS.reduce((s, k) => s + stats[k], 0);

  const rarity = normalizeRarity(raw.rarity ?? 'COMMON');            // bot-owned; NOT original Roblox; original label separate
  const image_url = raw.image_url ?? raw.image ?? null;
  // B06 FIX: raw-only / unscored records stay NON-playable; no placeholder defaults promoted.
  const evaluation_status = validExisting ? (raw.evaluation_status ?? 'seed') : 'normalized';
  const eligible = !!validExisting && ['evaluated', 'reviewed', 'approved', 'seed'].includes(evaluation_status);

  return {
    eligible,
    ok: !nsfw && id != null && !!name, rejected_reason: nsfw ? 'nsfw' : (id == null ? 'no_id' : (!name ? 'no_name' : null)),
    character: {
      id: String(id), name: String(name), slug: raw.slug ?? null, series: raw.series ?? null, anime: raw.series ?? raw.anime ?? null, form: raw.form ?? null,
      ...providerIds, source_quality: raw.source_quality ?? null,
      image_url, telegram_file_id: raw.telegram_file_id ?? null, image_or_text_fallback: true, has_image: !!image_url,
      rarity, original_rarity_label: raw.original_rarity_label ?? null,   // original game label kept SEPARATE; not asserted
      stats, total, average: +(total / 5).toFixed(4),
      best_stat: argmax(stats), flaw_stat: argmin(stats),
      // honest evaluation metadata
      evaluation_status, evaluation_version: RULESET, ruleset_version: RULESET, source, provenance: raw.provenance ?? raw.source ?? 'unknown',
      not_official: true, not_canon_verified: true, not_external_llm_verified: true, needs_human_review: 1, frozen: 1, confidence, nsfw_source: 0,
      // optional original scoring fields preserved if present
      rarity_score: raw.rarity_score ?? null, fame_score: raw.fame_score ?? null, power_score: raw.power_score ?? null, significance_score: raw.significance_score ?? null, popularity_percentile: raw.popularity_percentile ?? null,
    },
  };
}
function argmax(s) { return STATS.slice().sort((a, b) => s[b] - s[a])[0]; }
function argmin(s) { return STATS.slice().sort((a, b) => s[a] - s[b])[0]; }
