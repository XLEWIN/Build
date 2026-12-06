// Safe chunked publish: existing guards; deterministic rarity; updates existing rows then flips active_version.
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { requireAdmin } from '../lib/auth.js';
import { enforceQuotas, QUOTA, TIERS } from '../lib/rarity.js';
import { validatePool, perStatStats, identicalVectorRate, MIN_POOL, isPoolEligible } from '../lib/pool/eligibility.js';
import { activeVersion } from '../lib/pool/publish.js';

const STATS = ['strength','speed','abilities','iq','durability'];
const clamp100 = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
const logScore = (n, scale = 100000) => { const v = Number(n); if (!Number.isFinite(v) || v <= 0) return 0; return clamp100(100 * Math.log1p(v) / Math.log1p(scale)); };
function stableId(raw = {}) { const n = Number(raw.anilist_id ?? raw.id ?? raw.mal_id ?? 0); if (Number.isFinite(n)) return Math.abs(Math.trunc(n)); const s = String(raw.name ?? raw.display_name ?? raw.name_full ?? ''); let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
function fameScore(raw = {}, animePopularity = 0) {
  const rank = raw.favourites != null ? logScore(raw.favourites, 100000) : (raw.fame_score != null ? clamp100(raw.fame_score) : (raw.popularity_percentile != null ? clamp100(raw.popularity_percentile) : (raw.significance_score != null ? clamp100(raw.significance_score) : 0)));
  const mainRole = Number(raw.role_main ?? raw.roleMain ?? 0) === 1 ? 1 : 0;
  const animePop = logScore(animePopularity ?? raw.anime_popularity ?? raw.animePopularity ?? raw.popularity_percentile ?? raw.popularity ?? raw.power_score ?? 0, 100000);
  return rank + mainRole + animePop + stableId(raw);
}
async function setCp(key, val) { try { await db.run(sql`INSERT OR REPLACE INTO preload_checkpoint(key,value) VALUES (${key},${String(val)})`); } catch (e) { console.error('checkpoint write failed', String(e?.message || e)); } }
async function getCp(key) { try { return +((await db.get(sql`SELECT value FROM preload_checkpoint WHERE key=${key}`))?.value ?? 0); } catch (e) { console.error('checkpoint read failed', String(e?.message || e)); return 0; } }

export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  try {
    const version = input.version || ('promote-' + (Date.now() >>> 0));
    const active = await activeVersion(db);
    const activeRows = await db.all(sql`SELECT id,anilist_id,name,rarity,strength,speed,abilities,iq,durability,evaluation_status,frozen,nsfw_source,pool_version,popularity_percentile,total,average FROM playable_characters WHERE evaluation_status='seed' AND COALESCE(nsfw_source,0)=0 AND frozen=1 AND COALESCE(pool_version,'')=${active}`);
    const stagedRows = await db.all(sql`SELECT id,anilist_id,name,rarity,strength,speed,abilities,iq,durability,evaluation_status,frozen,nsfw_source,pool_version,popularity_percentile,total,average FROM playable_characters WHERE evaluation_status='seed' AND COALESCE(nsfw_source,0)=0 AND frozen=1 AND COALESCE(pool_version,'') IN ('','current')`);
    const byId = new Map();
    for (const r of activeRows) byId.set(String(r.id), r);
    for (const r of stagedRows) byId.set(String(r.id), r);
    const eligible = [...byId.values()].filter(isPoolEligible);

    const rawByAnilist = new Map();
    const rawById = new Map();
    try {
      const raws = await db.all(sql`SELECT id, anilist_id, favourites, role_main, popularity_percentile FROM character_raw`);
      for (const rr of raws) { rawById.set(String(rr.id), rr); if (rr.anilist_id != null) rawByAnilist.set(String(rr.anilist_id), rr); }
    } catch (e) { console.error('publishFullPool: raw read failed', String(e?.message || e)); }

    const rows = eligible.map(r => {
      const raw = rawByAnilist.get(String(r.anilist_id ?? '')) ?? rawById.get(String(r.id ?? '')) ?? r;
      const animePopularity = Number(r.anime_popularity ?? raw.popularity_percentile ?? r.popularity_percentile ?? 0) || 0;
      const fame = fameScore(raw, animePopularity);
      return { ...r, fame_score: fame, rarity_score: fame };
    });
    rows.sort((a, b) => b.fame_score - a.fame_score || stableId(a) - stableId(b) || String(a.id).localeCompare(String(b.id)));
    const N = rows.length;
    const target = { MYTHICAL: Math.max(1, Math.floor(N * QUOTA.MYTHICAL)), LEGENDARY: Math.floor(N * QUOTA.LEGENDARY), EPIC: Math.floor(N * QUOTA.EPIC), RARE: Math.floor(N * QUOTA.RARE), UNCOMMON: Math.floor(N * QUOTA.UNCOMMON) };
    const top = target.MYTHICAL + target.LEGENDARY + target.EPIC + target.RARE + target.UNCOMMON;
    target.COMMON = Math.max(0, Math.min(N - top, Math.floor(N * QUOTA.COMMON)));
    let cursor = 0;
    for (const tier of ['MYTHICAL','LEGENDARY','EPIC','RARE','UNCOMMON','COMMON']) { const n = target[tier] ?? 0; for (let i = 0; i < n && cursor < N; i++, cursor++) rows[cursor].rarity = tier; }

    const check = validatePool(rows, { minPool: input.minPool ?? MIN_POOL });
    if (!check.ok) return { ok: false, reason: check.reason, identical_vector_rate: check.identical_vector_rate ?? null, count: rows.length };
    for (const r of rows) { if (!Number.isFinite(r.rarity_score)) r.rarity_score = 0; r.nsfw_source = r.nsfw_source ?? 0; }
    enforceQuotas(rows);
    const tier_counts = Object.fromEntries(TIERS.map(t => [t, rows.filter(r => r.rarity === t).length]));
    for (const t of TIERS) { const cap = Math.max(t === 'MYTHICAL' ? 1 : 0, Math.floor(N * QUOTA[t])); const allowed = Math.max(1, Math.ceil(N * 0.02)); if (Math.abs(tier_counts[t] - cap) > allowed) return { ok: false, reason: 'quota_mismatch', tier_counts, cap, allowed }; }

    const chunkSize = Math.max(1, Math.min(500, +(input.chunkSize ?? 100)));
    const cpKey = 'publishFullPool_' + version;
    const offset = input.reset ? 0 : await getCp(cpKey);
    if (input.reset) await setCp(cpKey, 0);
    const slice = rows.slice(offset, offset + chunkSize);
    for (let i = 0; i < slice.length; i += 25) {
      const batch = slice.slice(i, i + 25);
      await Promise.all(batch.map(r => db.run(sql`UPDATE playable_characters SET rarity=${r.rarity}, pool_version=${version}, playable=1, total=${STATS.reduce((s,k)=>s+r[k],0)}, average=${STATS.reduce((s,k)=>s+r[k],0)/5}, evaluation_status=${r.evaluation_status}, frozen=1, nsfw_source=${r.nsfw_source ?? 0} WHERE id=${r.id}`)));
    }
    const nextOffset = offset + slice.length;
    await setCp(cpKey, nextOffset);
    const done = nextOffset >= rows.length;
    if (done) await db.run(sql`INSERT OR REPLACE INTO pool_meta(key,value) VALUES ('active_version',${version})`);
    return { ok: true, version, published: rows.length, writtenThisCall: slice.length, offset, nextOffset, done, tier_counts, per_stat: perStatStats(rows), identical_vector_rate: identicalVectorRate(rows) };
  } catch (e) { return { ok: false, reason: 'error', error: String(e?.message || e) }; }
}
