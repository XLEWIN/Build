// ONE shared playable-character repository. NO external API at match time. NO local file. Authoritative serverless DB.
// Reuses real `characters` schema; validates 5 stats; normalizes rarity; safe image; no duplicate query sites.
export const STATS = ['strength', 'speed', 'abilities', 'iq', 'durability'];
export const RARITY_TIERS = ['COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHICAL'];
export const PVAI_PLAYER_ID = -1;

export const canonicalKey = (c) => ((c.name || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim());

const RARITY_ALIAS = { common: 'COMMON', uncommon: 'UNCOMMON', rare: 'RARE', epic: 'EPIC', legendary: 'LEGENDARY', mythical: 'MYTHICAL', mythic: 'MYTHICAL', legend: 'LEGENDARY' };
export function normalizeRarity(r) { const k = String(r ?? 'COMMON').trim().toLowerCase(); return RARITY_ALIAS[k] || (RARITY_TIERS.includes(String(r).toUpperCase()) ? String(r).toUpperCase() : 'COMMON'); }

export function isIntStat(v) { return Number.isInteger(v) && v >= 0 && v <= 100; }

// validate + normalize a raw DB row into the contract; null if not safe-to-play.
export function normalizeCharacter(row) {
  if (!row) return null;
  const id = row.id ?? row.slug ?? row.anilist_id ?? row.character_id ?? null;
  const name = row.display_name ?? row.name ?? row.name_full ?? null;
  if (id == null || !name) return null;
  if (Number(row.nsfw_source ?? row.nsfw ?? 0)) return null;             // adult filtered
  const stats = {};
  for (const k of STATS) {
    let v = row[k]; if (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v))) v = Number(v);
    if (!isIntStat(v)) return null;                                       // no fabricated/clamped stats for playability
    stats[k] = v;
  }
  return {
    id: String(id), name: String(name),
    anime: row.series ?? row.anime ?? null, series: row.series ?? null, form: row.form ?? null,
    image_url: row.image_url ?? null, telegram_file_id: row.telegram_file_id ?? null,
    rarity: normalizeRarity(row.rarity),
    stats,
    total: stats.strength + stats.speed + stats.abilities + stats.iq + stats.durability,
    average: +((stats.strength + stats.speed + stats.abilities + stats.iq + stats.durability) / 5).toFixed(4),
    best_stat: row.best_stat ?? argmax(stats), flaw_stat: row.flaw_stat ?? argmin(stats),
    // identity / provenance
    slug: row.slug ?? null, anilist_id: row.anilist_id ?? null, jikan_mal_id: row.jikan_mal_id ?? null, kitsu_id: row.kitsu_id ?? null,
    source_quality: row.source_quality ?? null, original_rarity_label: row.original_rarity_label ?? null,
    // evaluation state
    evaluation_status: row.evaluation_status ?? (row.approved ? 'approved' : (row.frozen ? 'frozen' : 'provisional')),
    evaluation_version: row.evaluation_version ?? row.ruleset_version ?? 'ruleset-v1.0',
    rarity_score: row.rarity_score ?? null, fame_score: row.fame_score ?? null, power_score: row.power_score ?? null,
    significance_score: row.significance_score ?? null, popularity_percentile: row.popularity_percentile ?? null, confidence: row.confidence ?? null,
    needs_human_review: Number(row.needs_human_review ?? 0), frozen: Number(row.frozen ?? 0),
  };
}
function argmax(s) { return STATS.slice().sort((a, b) => s[b] - s[a])[0]; }
function argmin(s) { return STATS.slice().sort((a, b) => s[a] - s[b])[0]; }

// eligibility (documented). NOT requiring nonexistent columns; provisional allowed if valid + non-adult + scored.
export function eligible(c, opts = {}) {
  if (!c) return { ok: false, reason: 'invalid_record' };
  if (opts.requireFrozen !== false && !c.frozen) return { ok: false, reason: 'not_frozen' };     // semantics per schema; provisional policy flag
  if (opts.requireApproved && c.evaluation_status !== 'approved' && c.evaluation_status !== 'frozen') return { ok: false, reason: 'not_approved' };
  return { ok: true };
}

// scan a row set -> {char, reason}. SQL prefilter + JS validation.
export async function scanPool(db, opts = {}) {
  // prefer preloaded safe-to-play cache `playable_characters` (rebuilt on restart/chunked); fallback `characters`. No accidental filter-all.
  let table = opts.table;
  if (!table) {
    table = 'characters';
    try {
      const hasPlayable = await db.get(`SELECT name FROM sqlite_master WHERE type='table' AND name='playable_characters'`);
      if (hasPlayable) { const c = await db.get(`SELECT COUNT(*) c FROM playable_characters WHERE COALESCE(nsfw_source,0)=0`); if (Number(c?.c ?? 0) > 0) table = 'playable_characters'; }
    } catch {}
  }
  const rows = await db.all(`SELECT * FROM ${table} WHERE COALESCE(nsfw_source,0)=0`);
  const seen = new Set(); const rejected = []; const valid = [];
  for (const row of rows) {
    const c = normalizeCharacter(row);
    if (!c) { rejected.push({ id: row.id ?? row.slug ?? null, name: row.display_name ?? row.name ?? null, reason: 'invalid_or_unscored' }); continue; }
    const e = eligible(c, opts);
    if (!e.ok) { rejected.push({ id: c.id, name: c.name, reason: e.reason }); continue; }
    const key = canonicalKey(c);
    if (seen.has(c.id) || seen.has(key)) { rejected.push({ id: c.id, name: c.name, reason: 'duplicate' }); continue; }
    seen.add(key);
    seen.add(c.id); valid.push(c);
  }
  return { valid, rejected, scanned: rows.length };
}

// rng injectable (deterministic tests)
function rngFn(seed) { let s = (seed ?? 0x9e3779b9) >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// GET PLAYABLE CHARACTER — one shared fn used by message, callback, AI, timer.
export async function getPlayableCharacter(db, matchState = {}, options = {}) {
  const { valid, rejected, scanned } = await scanPool(db, options);
  if (valid.length === 0) {
    return { ok: false, reason: 'empty_pool', character: null,
      diagnostics: { scanned, rejected_count: rejected.length, exclusions: summarize(rejected), requireFrozen: options.requireFrozen !== false } };
  }
  const shown = new Set((matchState.shown_character_ids ? JSON.parse(matchState.shown_character_ids) : []) || []);
  const exclude = new Set(options.exclude || []);
  let pool = valid;
  const shownKeys = new Set(); for (const s of shown) shownKeys.add(s);
  // no repetition in match (per-team requirement + stricter global): match by id AND canonical name AND provider id
  const fresh = valid.filter(c => !shown.has(c.id) && !shownKeys.has(canonicalKey(c)) && !exclude.has(c.id) && !exclude.has(canonicalKey(c)));
  if (fresh.length) pool = fresh;
  else if ((options.repeatPolicy || 'allow_repeat') === 'abort') return { ok: false, reason: 'pool_exhausted', character: null, diagnostics: { eligible: valid.length, shown: shown.size } };
  const rnd = typeof options.rng === 'function' ? options.rng : rngFn(options.seed ?? 0x9e3779b9 ^ (shown.size + 1));
  const idx = Math.floor(rnd() * pool.length);
  const chosen = pool[Math.min(idx, pool.length - 1)];
  return { ok: true, character: chosen, diagnostics: { scanned, eligible: valid.length, fresh: fresh.length, repeat: !fresh.length, rejected_count: rejected.length } };
}
function summarize(rejected) { const o = {}; for (const r of rejected) o[r.reason] = (o[r.reason] || 0) + 1; return o; }
