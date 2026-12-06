// Read-only promote→publish funnel diagnostics. No writes; no publishPool; no checkpoint changes.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { requireAdmin } from '../lib/auth.js';
import { evaluateCharacter } from '../lib/character/evaluate.js';
import { statVariation, fameScore, animePopularityFor, assignRarity } from '../lib/character/promote-all.js';
import { isPoolEligible } from '../lib/pool/eligibility.js';
import { activeVersion } from '../lib/pool/publish.js';
import { scanPool } from '../lib/character/model.js';
import { STATS } from '../lib/engine/constants.js';
import { TIERS } from '../lib/rarity.js';

export default async function (input = {}, ctx = {}) {
  const auth = requireAdmin(ctx); if (!auth.ok) return { ok: false, reason: 'not_admin' };
  let stage = 'start';
  try {

  stage = 'rawTotal'; const rawTotalRow = await db.get(sql`SELECT COUNT(*) c FROM character_raw`);
  stage = 'rawNsfw'; const rawNsfwRow = await db.get(sql`SELECT COUNT(*) c FROM character_raw WHERE COALESCE(nsfw_source,0)=1`);
  stage = 'rawClean'; const rawCleanRow = await db.get(sql`SELECT COUNT(*) c FROM character_raw WHERE COALESCE(nsfw_source,0)=0`);
  stage = 'rawNoImage'; const rawNoImageRow = await db.get(sql`SELECT COUNT(*) c FROM character_raw WHERE COALESCE(nsfw_source,0)=0 AND COALESCE(image_url,'')=''`);
  stage = 'rawNoAnime'; const rawNoAnimeRow = await db.get(sql`SELECT COUNT(*) c FROM character_raw r WHERE COALESCE(r.nsfw_source,0)=0 AND NOT EXISTS (SELECT 1 FROM character_anime ca WHERE ca.character_raw_id=r.id)`);
  stage = 'rawInvalidName'; const rawInvalidNameRow = await db.get(sql`SELECT COUNT(*) c FROM character_raw WHERE COALESCE(nsfw_source,0)=0 AND COALESCE(TRIM(name_full),'')=''`);
  stage = 'raw'; const raw = [];
  for (let offset = 0; ; offset += 500) {
    const page = await db.all(sql`SELECT id,anilist_id,mal_id,kitsu_id,name_full,image_url,nsfw_source,role_main,popularity_percentile,favourites FROM character_raw WHERE COALESCE(nsfw_source,0)=0 ORDER BY id LIMIT 500 OFFSET ${offset}`);
    raw.push(...page); if (page.length < 500) break;
  }

  const rejectedReasons = {}; const promoted = [];
  for (const row of raw) {
    const { ok, character, rejected_reason } = evaluateCharacter(row, input);
    const animePopularity = character ? await animePopularityFor(db, 'character_raw', row) : 0;
    let c = null;
    if (character) {
      const stats = statVariation(row, character.stats, animePopularity);
      const total = STATS.reduce((sum, k) => sum + stats[k], 0);
      const ranked = [...STATS].sort((a, b) => stats[b] - stats[a]);
      c = { ...character, ...stats, stats, total, average: +(total / 5).toFixed(4), best_stat: ranked[0], flaw_stat: ranked[4],
        evaluation_status: 'seed', frozen: 1, nsfw_source: 0, fame_score: fameScore(row, animePopularity),
        popularity_percentile: row.popularity_percentile ?? character.popularity_percentile ?? null,
        rarity_score: Number.isFinite(Number(character.rarity_score)) ? Number(character.rarity_score) : null,
        anime_popularity: animePopularity, pool_version: null };
    }
    if (ok && c && !Number(row.nsfw_source) && isPoolEligible(c)) promoted.push(c);
    else {
      const reason = rejected_reason || (c && !isPoolEligible(c) ? 'ineligible' : 'invalid');
      rejectedReasons[reason] = (rejectedReasons[reason] || 0) + 1;
    }
  }

  stage = 'activeVersion'; const active = await activeVersion(db); let activeRows = []; let stagedRows = [];
  stage = 'activeRows'; activeRows = await db.all(sql`SELECT * FROM playable_characters WHERE evaluation_status='seed' AND COALESCE(nsfw_source,0)=0 AND frozen=1 AND COALESCE(pool_version,'')=${active}`);
  stage = 'stagedRows'; stagedRows = await db.all(sql`SELECT * FROM playable_characters WHERE evaluation_status='seed' AND COALESCE(nsfw_source,0)=0 AND frozen=1 AND COALESCE(pool_version,'') IN ('','current')`);

  const byId = new Map();
  for (const r of activeRows) byId.set(String(r.id), r);
  for (const r of stagedRows) byId.set(String(r.id), r);
  for (const r of promoted) byId.set(String(r.id), r);
  const idDedupBefore = activeRows.length + stagedRows.length + promoted.length;
  const eligible = [...byId.values()].filter(isPoolEligible);
  const seenVectors = new Set();
  const unique = eligible.filter(r => { const key = STATS.map(k => r[k]).join(':'); if (seenVectors.has(key)) return false; seenVectors.add(key); return true; });
  stage = 'assignRarity'; const ranked = await assignRarity(db, unique);
  const tierCounts = Object.fromEntries(TIERS.map(t => [t, ranked.filter(r => r.rarity === t).length]));

  stage = 'playableTotal'; const playableTotalRow = await db.get(sql`SELECT COUNT(*) c FROM playable_characters`);
  const playableNullRow = await db.get(sql`SELECT COUNT(*) c FROM playable_characters WHERE pool_version IS NULL`);
  const poolVersions = await db.all(sql`SELECT COALESCE(pool_version,'__NULL__') pool_version, COUNT(*) c FROM playable_characters GROUP BY pool_version ORDER BY pool_version`);
  stage = 'scanPool'; const scan = await scanPool(db, { requireFrozen: true });
  const scanReasons = {};
  for (const r of scan.rejected) scanReasons[r.reason] = (scanReasons[r.reason] || 0) + 1;

  return {
    ok: true, readOnly: true, noSideEffects: true, activeVersion: active,
    raw: { total: Number(rawTotalRow?.c ?? 0), nsfwFlagged: Number(rawNsfwRow?.c ?? 0), cleanNsfw0: Number(rawCleanRow?.c ?? 0),
      noImage: Number(rawNoImageRow?.c ?? 0), noAnimeEdge: Number(rawNoAnimeRow?.c ?? 0), invalidName: Number(rawInvalidNameRow?.c ?? 0) },
    afterIsPoolEligible: { count: promoted.length, rejected: raw.length - promoted.length, rejectedReasons },
    activeRows: activeRows.length, stagedRows: stagedRows.length,
    idDedup: { before: idDedupBefore, after: byId.size, dropped: idDedupBefore - byId.size, eligibleAfterIdDedup: eligible.length },
    seenVectorsDedup: { before: eligible.length, after: unique.length, dropped: eligible.length - unique.length },
    assignRarityInput: unique.length, publishPoolInput: ranked.length, tierCounts,
    playableCharacters: { total: Number(playableTotalRow?.c ?? 0), poolVersionNull: Number(playableNullRow?.c ?? 0), poolVersions },
    scanPool: { scanned: scan.scanned, playable: scan.valid.length, rejected: scan.rejected.length, rejectedReasons: scanReasons,
      note: 'scanPool does NOT filter pool_version, playable, or isPoolEligible; poolReport DOES' },
    guardsUnchanged: { minPool: 60, placeholderVectorRateMax: 0.02, duplicateId: true, duplicateVectorFilterInPromoteAll: true, publishPoolNotCalled: true }
  };
  } catch (e) { console.error('promoteDiagnostic failed', stage, String(e?.message || e)); return { ok: false, reason: 'error', stage, error: String(e?.message || e) }; }
}
