// BuildAnimeBot â€” Telegram Serverless (tgcloud) schema. SQLite-backed; NO foreign keys (PRAGMA off).
// Mirrors GAME-LOGIC / FINAL-REPORT / MASTER_PROMPT v1.0. totals computed in code.
// Deploying schema never migrates; run `npx tgcloud push` then `npx tgcloud migrate`.
import { table, integer, real, text, index, unique, uniqueIndex } from 'sdk/db';

const TIERS = ['COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHICAL']; // doc only

export const characters = table('characters', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  slug: text('slug').notNull().unique(),
  display_name: text('display_name').notNull(),
  native_name: text('native_name'),
  name_norm: text('name_norm').notNull(),
  series: text('series'),
  series_norm: text('series_norm'),
  form: text('form'),
  anilist_id: integer('anilist_id'),
  jikan_mal_id: integer('jikan_mal_id'),
  kitsu_id: text('kitsu_id'),
  source_quality: text('source_quality', { mode: 'json' }),
  identity_conflict: integer('identity_conflict').notNull().default(0),
  nsfw_source: integer('nsfw_source').notNull().default(0),
  injection_suspected: integer('injection_suspected').notNull().default(0),
  strength: integer('strength').notNull(),
  speed: integer('speed').notNull(),
  abilities: integer('abilities').notNull(),
  iq: integer('iq').notNull(),
  durability: integer('durability').notNull(),
  total: integer('total').notNull(),
  average: real('average').notNull(),
  best_stat: text('best_stat'),
  flaw_stat: text('flaw_stat'),
  popularity_percentile: real('popularity_percentile'),
  fame_score: integer('fame_score'),
  power_score: integer('power_score'),
  significance_score: integer('significance_score'),
  rarity_score: real('rarity_score'),
  rarity_recommended: text('rarity_recommended'),
  rarity: text('rarity').notNull(),                 // COMMON..MYTHICAL (final, post-quota)
  original_rarity_label: text('original_rarity_label'), // original game only; separate
  mode_pool: text('mode_pool', { mode: 'json' }),
  tags: text('tags', { mode: 'json' }),
  blurb: text('blurb'),
  evidence: text('evidence', { mode: 'json' }),
  confidence: real('confidence'),
  needs_human_review: integer('needs_human_review').notNull().default(1),
  reviewed_at: text('reviewed_at'),
  frozen: integer('frozen').notNull().default(0),
  ruleset_version: text('ruleset_version').notNull().default('1.0'),
  image_url: text('image_url'),
  telegram_file_id: text('telegram_file_id'),
  evaluation_status: text('evaluation_status').default('provisional'),  // raw|normalized|provisional|reviewed|approved|frozen
  provenance: text('provenance'),                              // source/provider; NOT a claim of official data
  evaluation_version: text('evaluation_version'),
}, (t) => ({
  idx_name: index('idx_characters_name').on(t.name_norm),
  idx_rarity: index('idx_characters_rarity').on(t.rarity),
  idx_anilist: index('idx_characters_anilist').on(t.anilist_id),
}));

export const aliases = table('aliases', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  character_id: integer('character_id').notNull(), // app-enforced (no FKs on platform)
  alias_norm: text('alias_norm').notNull(),
}, (t) => ({ idx_alias: index('idx_alias').on(t.alias_norm) }));

export const anime = table('anime', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  anilist_id: integer('anilist_id').unique(),
  mal_id: integer('mal_id'),
  title_romaji: text('title_romaji'),
  title_english: text('title_english'),
  title_native: text('title_native'),
  format: text('format'),
  type: text('type'),
  average_score: integer('average_score'),
  popularity: integer('popularity'),
  favourites: integer('favourites'),
  is_adult: integer('is_adult').default(0),
  season_year: integer('season_year'),
  source: text('source'),
  site_url: text('site_url'),
  cover_image: text('cover_image'),
  banner_image: text('banner_image'),
  source_api: text('source_api').default('anilist'),
}, (t) => ({ idx_anime_pop: index('idx_anime_pop').on(t.popularity) }));

export const character_raw = table('character_raw', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  anilist_id: integer('anilist_id').unique(),
  mal_id: integer('mal_id'), kitsu_id: text('kitsu_id'),
  name_norm: text('name_norm'),
  name_full: text('name_full'),
  name_native: text('name_native'),
  image_url: text('image_url'),
  favourites: integer('favourites'),
  gender: text('gender'),
  age: text('age'),
  description: text('description'), description_hash: text('description_hash'), injection_suspected: integer('injection_suspected').default(0),
  nsfw_source: integer('nsfw_source').default(0),
  role_main: integer('role_main').default(0),
  popularity_percentile: real('popularity_percentile'),
  raw_json: text('raw_json'),
  scored: integer('scored').default(0),
  scored_character_id: integer('scored_character_id'),
  source_api: text('source_api').default('anilist'),
}, (t) => ({ idx_raw_name: index('idx_raw_name').on(t.name_norm), idx_raw_nsfw: index('idx_raw_nsfw').on(t.nsfw_source) }));

export const character_anime = table('character_anime', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  character_raw_id: integer('character_raw_id').notNull(),
  anime_id: integer('anime_id').notNull(),
  character_role: text('character_role'),
}, (t) => ({ idx_ca_c: index('idx_ca_c').on(t.character_raw_id), idx_ca_a: index('idx_ca_a').on(t.anime_id),
  uq_ca: uniqueIndex('uq_ca').on(t.character_raw_id, t.anime_id) }));

export const raw_source_cache = table('raw_source_cache', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  source: text('source').notNull(),
  query_or_id: text('query_or_id').notNull(),
  payload_json: text('payload_json'),
  fetched_at: integer('fetched_at', { mode: 'timestamp' }),
}, (t) => ({ idx_cache_at: index('idx_cache_at').on(t.fetched_at) }));

export const review_queue = table('review_queue', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  character_slug: text('character_slug'),
  reason: text('reason'),
});

// match runtime (persistent; not in-memory)
export const match_state = table('match_state', {
  match_id: text('match_id').primaryKey(),
  chat_id: integer('chat_id'),
  mode: text('mode'),
  table_size: integer('table_size'),
  format: text('format'),
  state: text('state'),
  updated_at: integer('updated_at', { mode: 'timestamp' }),
});
export const match_picks = table('match_picks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  match_id: text('match_id').notNull(),
  player_id: integer('player_id').notNull(),
  slot: text('slot').notNull(),
  character_id: integer('character_id').notNull(),
}, (t) => ({ idx_mp: index('idx_mp').on(t.match_id, t.player_id) }));


// ---- /build match persistence (additive; no FKs; DB is source of truth) ----
export const build_challenges = table('build_challenges', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  challenge_id: text('challenge_id').notNull().unique(), chat_id: integer('chat_id'), chat_type: text('chat_type'),
  challenger_id: integer('challenger_id'), challenger_name: text('challenger_name'), target_id: integer('target_id'), target_name: text('target_name'),
  status: text('status').notNull(), created_at: real('created_at'), expires_at: real('expires_at'), match_id: text('match_id'), version: integer('version').default(0),
});
export const build_matches = table('build_matches', {
  id: integer('id').primaryKey({ autoIncrement: true }), match_id: text('match_id').notNull().unique(),
  match_type: text('match_type').notNull(), chat_id: integer('chat_id'), chat_type: text('chat_type'),
  p1_id: integer('p1_id'), p1_name: text('p1_name'), p2_id: integer('p2_id'), p2_name: text('p2_name'),
  status: text('status').notNull(), mode: text('mode').default('standard'), scoring: text('scoring').default('total'),
  active_player: integer('active_player'), turn_id: text('turn_id'), turn_no: integer('turn_no').default(0),
  current_character_id: text('current_character_id'), current_character_json: text('current_character_json'), selected_stat: text('selected_stat'),
  turn_started_at: real('turn_started_at'), deadline: real('deadline'), warned_10: integer('warned_10').default(0), warned_5: integer('warned_5').default(0), auto_locked: integer('auto_locked').default(0),
  panel_message_id: integer('panel_message_id'), panel_chat_id: integer('panel_chat_id'), panel_is_media: integer('panel_is_media').default(0), panel_media_file_id: text('panel_media_file_id'),
  shown_character_ids: text('shown_character_ids').default('[]'), p1_passes: integer('p1_passes').default(2), p2_passes: integer('p2_passes').default(2),
  created_at: real('created_at'), started_at: real('started_at'), completed_at: real('completed_at'),
  final_result_json: text('final_result_json'), reward_finalized: integer('reward_finalized').default(0), version: integer('version').default(0), failure_reason: text('failure_reason'),
  // PHASE 2: authoritative single-row match state (outbox inside JSON). Old columns kept for compatibility; never dropped manually.
  state_json: text('state_json'), pool_version: text('pool_version'), judge_version: text('judge_version'),
}, (t) => ({ idx_bm_deadline: index('idx_bm_deadline').on(t.deadline), idx_bm_status: index('idx_bm_status').on(t.status) }));
export const build_assignments = table('build_assignments', {
  id: integer('id').primaryKey({ autoIncrement: true }), match_id: text('match_id').notNull(), player_id: integer('player_id').notNull(),
  stat_key: text('stat_key').notNull(), character_id: text('character_id').notNull(), character_name: text('character_name'),
  assigned_value: integer('assigned_value').notNull(), character_json: text('character_json'), assigned_at: real('assigned_at'), source: text('source').default('manual'),
}, (t) => ({ uq: unique('uq_assignment').on(t.match_id, t.player_id, t.stat_key) }));
export const build_actions = table('build_actions', {
  id: integer('id').primaryKey({ autoIncrement: true }), match_id: text('match_id'), turn_id: text('turn_id'), actor_id: integer('actor_id'),
  action: text('action'), character_id: text('character_id'), stat_key: text('stat_key'), ts: real('ts'), outcome: text('outcome'),
});
export const build_active_player = table('build_active_player', { player_id: integer('player_id').primaryKey(), match_id: text('match_id').notNull(), expires_at: real('expires_at') });
export const build_rewards = table('build_rewards', { match_id: text('match_id').primaryKey(), finalized_at: real('finalized_at'), detail_json: text('detail_json') });
export const build_match_history = table('build_match_history', {
  match_id: text('match_id').primaryKey(), match_type: text('match_type'), chat_id: integer('chat_id'), p1_id: integer('p1_id'), p2_id: integer('p2_id'),
  winner: integer('winner'), outcome: text('outcome'), p1_total: real('p1_total'), p2_total: real('p2_total'), draw: integer('draw'), completed_at: real('completed_at'), result_json: text('result_json'),
});

// ---- preload: safe-to-play cache (rebuilt chunked on start/reboot/big update; read-only at match time) ----
export const playable_characters = table('playable_characters', {
  id: text('id').primaryKey(),                              // normalized id; preserve source identity
  name: text('name').notNull(), name_norm: text('name_norm'), anime: text('anime'), series: text('series'), form: text('form'),
  image_url: text('image_url'), telegram_file_id: text('telegram_file_id'), rarity: text('rarity').notNull().default('COMMON'),
  strength: integer('strength').notNull(), speed: integer('speed').notNull(), abilities: integer('abilities').notNull(),
  iq: integer('iq').notNull(), durability: integer('durability').notNull(), total: integer('total').notNull(), average: real('average').notNull(),
  best_stat: text('best_stat'), flaw_stat: text('flaw_stat'),
  anilist_id: integer('anilist_id'), jikan_mal_id: integer('jikan_mal_id'), kitsu_id: text('kitsu_id'), source_quality: text('source_quality', { mode: 'json' }),
  original_rarity_label: text('original_rarity_label'), evaluation_status: text('evaluation_status').default('provisional'), evaluation_version: text('evaluation_version').default('ruleset-v1.0'),
  nsfw_source: integer('nsfw_source').notNull().default(0), frozen: integer('frozen').notNull().default(1),
  source_character_id: text('source_character_id'), loaded_at: integer('loaded_at', { mode: 'timestamp' }), ruleset_version: text('ruleset_version').default('ruleset-v1.0'),
  pool_version: text('pool_version').default('current'), playable: integer('playable').default(1),
}, (t) => ({ idx_playable_name: index('idx_playable_name').on(t.name_norm), idx_playable_rarity: index('idx_playable_rarity').on(t.rarity),
  idx_playable_pool: index('idx_playable_pool').on(t.pool_version, t.playable, t.nsfw_source) }));
export const preload_checkpoint = table('preload_checkpoint', { key: text('key').primaryKey(), value: text('value') });


// ---- PHASE 2 engine support (additive; no drop) ----
export const processed_updates = table('processed_updates', { update_id: integer('update_id').primaryKey(), ts: real('ts') });
export const rate_limit = table('rate_limit', { key: text('key').primaryKey(), window_start: real('window_start'), n: integer('n').default(0) });
export const tg_retry = table('tg_retry', { chat_id: integer('chat_id').primaryKey(), retry_after: real('retry_after') });
export const ingest_state = table('ingest_state', { key: text('key').primaryKey(), value: text('value') });
export const pool_meta = table('pool_meta', { key: text('key').primaryKey(), value: text('value') });
export const character_ids = table('character_ids', { character_id: text('character_id').notNull(), provider: text('provider').notNull(), provider_id: text('provider_id').notNull() }, (t) => ({ uq_provider: unique('uq_provider_id').on(t.provider, t.provider_id) }));
export const llm_outputs = table('llm_outputs', { id: integer('id').primaryKey({ autoIncrement: true }), character_id: text('character_id'), ruleset_version: text('ruleset_version'), model: text('model'), prompt_hash: text('prompt_hash'), request: text('request'), response: text('response'), valid: integer('valid'), created_at: real('created_at') });
