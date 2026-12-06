// promoteAll hardened: idempotent, bounded per invocation, resumable offset, no silent catches. NO schema change. /build untouched.
// After promoted rows, unify via EXISTING publishPool (no new versioning; pool_version + pool_meta.active_version atomic). 
import { sql } from 'sdk/db';
import { evaluateCharacter } from './evaluate.js';
import { tableExists } from '../core/db.js';
import { publishPool, activeVersion } from '../pool/publish.js';
import { isPoolEligible } from '../pool/eligibility.js';
import { STATS } from '../engine/constants.js';
import { QUOTA, TIERS } from '../rarity.js';

const clamp100 = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
const mod100 = (n) => ((Math.round(Number(n) || 0) % 100) + 100) % 100;

// Approved Phase 2 addition: deterministic, bot-owned variation; NOT canon, NOT official stats, no Math.random.
// Inputs are real AniList data + real `anime.popularity`, plus stable AniList id tie-break.
// `favourites rank` = favourites count normalized 0..100; role = main vs side; anime popularity = ANIME popularity 0..100.
function logScore(n, scale = 100000) {
  const v = Number(n); if (!Number.isFinite(v) || v <= 0) return 0;
  return clamp100(100 * Math.log1p(v) / Math.log1p(scale));
}
function favouritesRank(raw = {}) {
  if (raw.favourites != null) return logScore(raw.favourites, 100000);
  if (raw.fame_score != null) return clamp100(raw.fame_score);
  if (raw.popularity_percentile != null) return clamp100(raw.popularity_percentile);
  if (raw.significance_score != null) return clamp100(raw.significance_score);
  return 0;
}
function stableId(raw = {}) {
  const n = Number(raw.anilist_id ?? raw.id ?? raw.mal_id ?? 0);
  if (Number.isFinite(n)) return Math.abs(Math.trunc(n));
  const s = String(raw.name ?? raw.display_name ?? raw.name_full ?? ''); let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}
export function fameScore(raw = {}, animePopularity = 0) {   // same deterministic inputs as statVariation; no Math.random
  const rank = favouritesRank(raw);
  const mainRole = Number(raw.role_main ?? raw.roleMain ?? 0) === 1 ? 1 : 0;
  const animePop = logScore(animePopularity ?? raw.anime_popularity ?? raw.animePopularity ?? raw.anime?.popularity ?? raw.popularity ?? raw.popularity_percentile ?? raw.power_score ?? 0, 100000);
  return rank + mainRole + animePop + stableId(raw);          // favourites rank + main/side + ANIME popularity + stable id tie-break
}
export function statVariation(raw = {}, baseStats = {}, animePopularity = 0) {
  const rank = favouritesRank(raw);                         // favourites rank 0..100
  const mainRole = Number(raw.role_main ?? raw.roleMain ?? 0) === 1 ? 1 : 0; // main vs side
  const animePop = logScore(animePopularity ?? raw.anime_popularity ?? raw.animePopularity ?? raw.popularity_percentile ?? 0, 100000); // ANIME popularity 0..100
  const id = stableId(raw);
  const out = {};
  STATS.forEach((k, i) => {
    const base = clamp100(baseStats[k] ?? 32);
    const rankShift = Math.round((rank - 50) / 10);          // +/-5 max
    const roleShift = mainRole ? 1 : -1;                     // tiny main/side variation
    const animeShift = Math.round((animePop - 50) / 10);     // +/-5 max
    const stat = clamp100(base + rankShift + roleShift + animeShift);           // preserve popularity tier
    out[k] = clamp100(stat + (((id * (i * 7 + 13)) % 9) - 4));                  // approved deterministic per-id tie-break; no random
  });
  return out;                                                // integer 0..100; no random; no attack/defense; no schema change
}

export async function animePopularityFor(db, table, row) {
  const explicit = Number(row.anime_popularity ?? row.animePopularity ?? NaN);
  if (Number.isFinite(explicit)) return explicit;
  try {
    if (table === 'character_raw') {
      const rawId = row.id ?? row.rowid; if (rawId == null) return 0;
      const r = await db.get(sql`SELECT COALESCE(MAX(a.popularity),0) p FROM character_anime ca LEFT JOIN anime a ON (a.anilist_id=ca.anime_id OR a.id=ca.anime_id) WHERE ca.character_raw_id=${rawId}`);
      return Number(r?.p ?? 0) || 0;
    }
    return Number(row.popularity_percentile ?? row.power_score ?? row.fame_score ?? 0) || 0;
  } catch (e) { console.error('anime popularity read failed', String(e?.message || e)); return 0; } // no silent catch; deterministic fallback
}

async function upsertPlayable(db, c) {
  let poolVersion = c.pool_version ?? null;
  let playable = c.playable ?? 1;
  try { const ex = await db.get(sql`SELECT pool_version, playable FROM playable_characters WHERE id=${c.id}`); if (ex) { poolVersion = ex.pool_version ?? poolVersion; playable = ex.playable ?? playable; } } catch (e) { console.error('upsertPlayable: preserve pool_version/playable read failed', c.id, String(e?.message || e)); }
  await db.run(sql`INSERT OR REPLACE INTO playable_characters(
    id,name,name_norm,anime,series,form,image_url,telegram_file_id,rarity,strength,speed,abilities,iq,durability,total,average,best_stat,flaw_stat,
    anilist_id,jikan_mal_id,kitsu_id,source_quality,original_rarity_label,evaluation_status,evaluation_version,nsfw_source,frozen,source_character_id,loaded_at,ruleset_version,pool_version,playable)
    VALUES (${c.id},${c.name},${c.name.toLowerCase()},${c.anime ?? null},${c.series ?? null},${c.form ?? null},${c.image_url ?? null},${c.telegram_file_id ?? null},${c.rarity},
    ${c.stats.strength},${c.stats.speed},${c.stats.abilities},${c.stats.iq},${c.stats.durability},${c.total},${c.average},${c.best_stat ?? null},${c.flaw_stat ?? null},
    ${c.anilist_id ?? null},${c.jikan_mal_id ?? null},${c.kitsu_id ?? null},${JSON.stringify(c.source_quality ?? {})},${c.original_rarity_label ?? null},
    'seed',${c.evaluation_version ?? 'ruleset-v1.0'},0,1,${c.id},${Date.now()},${c.evaluation_version ?? 'ruleset-v1.0'},${poolVersion},${playable})`);
}

async function setCp(db, key, val) { try { await db.run(sql`INSERT OR REPLACE INTO preload_checkpoint(key,value) VALUES (${key},${String(val)})`); } catch (e) { console.error('checkpoint write failed', String(e?.message || e)); } }
async function getCp(db, key) { try { return +((await db.get(sql`SELECT value FROM preload_checkpoint WHERE key=${key}`))?.value ?? 0); } catch (e) { console.error('checkpoint read failed', String(e?.message || e)); return 0; } }

async function sources(db, includeRaw) { const out = []; if (await tableExists(db, 'characters')) out.push('characters'); if (includeRaw && await tableExists(db, 'character_raw')) out.push('character_raw'); return out; }

export async function promoteSourceChunk(db, table, opts = {}) {
  const chunkSize = Math.max(1, Math.min(1000, +(opts.chunkSize ?? 200)));
  const cpKey = 'promoteAll_' + table; const offset = opts.recompute ? Number(opts.offset ?? 0) : (Number.isFinite(+opts.offset) ? +opts.offset : await getCp(db, cpKey));
  let total = 0; try { total = Number((await db.get(sql`SELECT COUNT(*) c FROM ${sql.raw(table)} WHERE COALESCE(nsfw_source,0)=0`))?.c ?? 0); } catch (e) { console.error('count failed', String(e?.message || e)); }
  const rows = await db.all(sql`SELECT * FROM ${sql.raw(table)} WHERE COALESCE(nsfw_source,0)=0 ORDER BY 1 LIMIT ${chunkSize} OFFSET ${offset}`);   // ORDER BY stable resume
  let promoted = 0, rejected = 0; const rejectedReasons = {}; const promotedRows = [];
  for (const row of rows) {
    const { ok, character, rejected_reason } = evaluateCharacter(row, opts);
    const animePopularity = character ? await animePopularityFor(db, table, row) : 0;
    let c = null;
    if (character) {
      const stats = statVariation(row, character.stats, animePopularity);   // approved deterministic variation; no random; no formula hiding
      const total = STATS.reduce((sum, k) => sum + stats[k], 0);
      const ranked = [...STATS].sort((a, b) => stats[b] - stats[a]);
      c = { ...character, ...stats, stats, total, average: +(total / 5).toFixed(4), best_stat: ranked[0], flaw_stat: ranked[4],
        evaluation_status: 'seed', frozen: 1, nsfw_source: 0,
        fame_score: fameScore(row, animePopularity),
        popularity_percentile: row.popularity_percentile ?? character.popularity_percentile ?? null,
        rarity_score: Number.isFinite(Number(character.rarity_score)) ? Number(character.rarity_score) : null,
        anime_popularity: animePopularity };
    }
    if (ok && c && !Number(row.nsfw_source) && isPoolEligible(c)) {
      try { await upsertPlayable(db, c); promoted++; promotedRows.push({ ...c, pool_version: null }); }
      catch (e) { rejected++; rejectedReasons.write = (rejectedReasons.write || 0) + 1; console.error('upsertPlayable failed', c.id, String(e?.message || e)); }
    } else { rejected++; const r = rejected_reason || (c && !isPoolEligible(c) ? 'ineligible' : 'invalid'); rejectedReasons[r] = (rejectedReasons[r] || 0) + 1; }
  }
  const newOffset = offset + rows.length; if (!opts.recompute) await setCp(db, cpKey, newOffset);
  const done = rows.length < chunkSize || newOffset >= total;
  return { ok: true, table, offset, read: rows.length, promoted, rejected, rejectedReasons, nextOffset: newOffset, total, done, promotedRows };
}

export async function assignRarity(db, rows) {   // full-set deterministic percentile tiers; no per-chunk drift; no Math.random; no rarity.js change
  const rawByAnilist = new Map();
  const rawById = new Map();
  try {
    const raws = await db.all(sql`SELECT id, anilist_id, favourites, role_main, popularity_percentile FROM character_raw`);
    for (const rr of raws) { rawById.set(String(rr.id), rr); if (rr.anilist_id != null) rawByAnilist.set(String(rr.anilist_id), rr); }
  } catch (e) { console.error('assignRarity: bulk raw read failed', String(e?.message || e)); }
  const scored = [];
  for (const r of rows) {
    const raw = rawByAnilist.get(String(r.anilist_id ?? '')) ?? rawById.get(String(r.id ?? r.rowid ?? '')) ?? r;
    const animePopularity = Number(r.anime_popularity ?? raw.popularity_percentile ?? r.popularity_percentile ?? 0) || 0;
    const fame = Number.isFinite(Number(r.fame_score)) ? Number(r.fame_score) : fameScore(raw, animePopularity);
    scored.push({ ...r, fame_score: fame, rarity_score: fame });
  }
  scored.sort((a, b) => b.fame_score - a.fame_score || stableId(a) - stableId(b) || String(a.id).localeCompare(String(b.id)));
  const N = scored.length; const target = {};
  target.MYTHICAL = Math.max(1, Math.floor(N * QUOTA.MYTHICAL));
  target.LEGENDARY = Math.floor(N * QUOTA.LEGENDARY);
  target.EPIC = Math.floor(N * QUOTA.EPIC);
  target.RARE = Math.floor(N * QUOTA.RARE);
  target.UNCOMMON = Math.floor(N * QUOTA.UNCOMMON);
  const top = target.MYTHICAL + target.LEGENDARY + target.EPIC + target.RARE + target.UNCOMMON;
  target.COMMON = Math.max(0, Math.min(N - top, Math.floor(N * QUOTA.COMMON)));
  let cursor = 0;
  for (const tier of ['MYTHICAL', 'LEGENDARY', 'EPIC', 'RARE', 'UNCOMMON', 'COMMON']) {
    const n = target[tier] ?? 0; for (let i = 0; i < n && cursor < N; i++, cursor++) scored[cursor].rarity = tier;
  }
  return scored;                                                // exact caps; rarity.js enforceQuotas remains safety net in publishPool
}

// full chunked rebuild; bounded per invocation; re-invoke to continue. NO maxChunks=100000.
export async function promoteAll(db, opts = {}) {
  const chunkSize = opts.chunkSize ?? 200; const maxChunks = Math.max(1, Math.min(50, +(opts.maxChunks ?? 1))); const includeRaw = opts.includeRaw ?? true;   // sane bounded per invocation
  if (!(await tableExists(db, 'playable_characters'))) return { ok: false, reason: 'no_playable_table' };
  const srcs = Array.isArray(opts.tables) ? opts.tables : await sources(db, includeRaw);
  const rebuild = opts.recompute ? (opts.rebuild === true) : (opts.rebuild !== false); // recompute updates in place; never wipe unless explicitly rebuild:true
  if (rebuild) { try { await db.run(sql`DELETE FROM playable_characters`); } catch (e) { console.error('rebuild clear failed', String(e?.message || e)); } for (const t of srcs) await setCp(db, 'promoteAll_' + t, 0); }
  let totalPromoted = 0, totalRejected = 0, chunks = 0; const perSource = {}; let promoted = []; const rejectedReasons = {}; let recomputedOffset = 0;
  let overallDone = true;
  const recomputeCpKey = 'promoteAll_recompute_' + (srcs[0] || 'unknown');   // durable recompute resume; does not reset promoteAll_<table>
  if (opts.recompute) {
    if (opts.resetRecompute) { for (const t of srcs) await setCp(db, 'promoteAll_recompute_' + t, 0); recomputedOffset = 0; } // explicit opt-in reset; only recompute checkpoints for selected sources
    else recomputedOffset = await getCp(db, recomputeCpKey);
  }
  for (const table of srcs) {
    let sourceDone = false;
    while (!sourceDone && chunks < maxChunks) {
      const r = await promoteSourceChunk(db, table, { ...opts, chunkSize, ...(opts.recompute ? { recompute: true, offset: recomputedOffset } : {}) });
      totalPromoted += r.promoted; totalRejected += r.rejected; chunks++; sourceDone = r.done; promoted = promoted.concat(r.promotedRows);
      if (opts.recompute) { recomputedOffset += r.read; await setCp(db, recomputeCpKey, recomputedOffset); }
      for (const [reason, n] of Object.entries(r.rejectedReasons || {})) rejectedReasons[reason] = (rejectedReasons[reason] || 0) + n;
      perSource[table] = { done: sourceDone, read: r.read, total: r.total, rejected: r.rejected, rejectedReasons: r.rejectedReasons, nextOffset: r.nextOffset };
    }
    if (chunks >= maxChunks && !sourceDone) { perSource[table] = { ...(perSource[table] || {}), done: false, bounded: true }; overallDone = false; break; }
    if (!sourceDone) overallDone = false;
  }
  overallDone = srcs.every(t => perSource[t]?.done === true);   // recompute; stale false flags cannot block final publish
  await setCp(db, 'promoteAll_status', overallDone ? 'complete' : 'bounded');
  const result = { ok: true, chunks, totalPromoted, totalRejected, rejectedReasons, sources: srcs, perSource, done: overallDone };
  // existing publishPool path; only after ALL bounded chunks drain; no fabrication. 
  if (opts.publish && result.done) {
    const version = opts.version || ('promote-' + (Date.now() >>> 0));
    let activeRows = []; let stagedRows = []; const active = await activeVersion(db);
    try { activeRows = await db.all(sql`SELECT * FROM playable_characters WHERE evaluation_status='seed' AND COALESCE(nsfw_source,0)=0 AND frozen=1 AND COALESCE(pool_version,'')=${active}`); } catch (e) { console.error('read active pool failed', String(e?.message || e)); }
    try { stagedRows = await db.all(sql`SELECT * FROM playable_characters WHERE evaluation_status='seed' AND COALESCE(nsfw_source,0)=0 AND frozen=1 AND COALESCE(pool_version,'') IN ('','current')`); } catch (e) { console.error('read staged pool failed', String(e?.message || e)); }
    const byId = new Map();                                      // activeRows + promoted + staged; union deduped by id
    for (const r of activeRows) byId.set(String(r.id), r);
    for (const r of stagedRows) byId.set(String(r.id), r);
    for (const r of promoted) byId.set(String(r.id), { ...r, pool_version: null });
    const eligible = [...byId.values()].filter(isPoolEligible);
    const unique = eligible;                                     // publishPool owns placeholder_vectors + duplicate_id; do not pre-drop rows
    const rows = await assignRarity(db, unique);                 // full-set fame rank + exact QUOTA tiers; rarity.js unchanged
    result.publish = await publishPool(db, { version, rows });   // all guards stay in publishPool; called ONCE on full list
  }
  return result;
}
