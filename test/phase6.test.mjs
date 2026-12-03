// PHASE 6 suites: no placeholder promotion, MIN_POOL, quota, versioned publish, poolReport (G4), seeds as JSON.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memDb } from './harness/sdk-shim.mjs';
import { STATS } from '../tgcloud/lib/engine/constants.js';

const mk = (i, over = {}) => ({ id: 'c' + i, name: 'Char ' + i, series: 'S', rarity: over.rarity || 'COMMON',
  strength: 30 + i % 40, speed: 35 + i % 35, abilities: 40 + i % 30, iq: 25 + i % 50, durability: 30 + i % 45,
  evaluation_status: over.evaluation_status || 'seed', nsfw_source: 0, frozen: 1, image_url: over.image_url ?? ('https://x/' + i + '.png'),
  popularity_percentile: over.popularity_percentile ?? 50, power_score: over.power_score ?? 50, significance_score: over.significance_score ?? 50, ...over });

test('B06: raw/normalized/provisional records are NOT eligible for the playable pool', async () => {
  const { isPoolEligible } = await import('../tgcloud/lib/pool/eligibility.js');
  assert.equal(isPoolEligible(mk(1, { evaluation_status: 'raw' })), false);
  assert.equal(isPoolEligible(mk(2, { evaluation_status: 'normalized' })), false);
  assert.equal(isPoolEligible(mk(3, { evaluation_status: 'provisional' })), false);  // B06 placeholder no longer auto-pool
  assert.equal(isPoolEligible(mk(4, { evaluation_status: 'seed' })), true);
  assert.equal(isPoolEligible(mk(5, { evaluation_status: 'reviewed' })), true);
  assert.equal(isPoolEligible(mk(6, { evaluation_status: 'approved' })), true);
  assert.equal(isPoolEligible(mk(7, { nsfw_source: 1 })), false);
  const bad = mk(8); bad.strength = null; assert.equal(isPoolEligible(bad), false);
});

test('G4: validatePool rejects placeholder/duplicate/invalid/under-MIN_POOL pools', async () => {
  const { validatePool } = await import('../tgcloud/lib/pool/eligibility.js');
  const identical = Array.from({ length: 60 }, (_, i) => mk(i, { strength: 32, speed: 32, abilities: 32, iq: 34, durability: 32 }));
  assert.equal(validatePool(identical, { minPool: 60 }).ok, false);       // placeholder-vector pool => 0
  assert.equal(validatePool(Array.from({ length: 60 }, (_, i) => mk(i)), { minPool: 60 }).ok, true);
  assert.equal(validatePool(Array.from({ length: 59 }, (_, i) => mk(i)), { minPool: 60 }).ok, false);
  const dup = Array.from({ length: 60 }, (_, i) => mk(i % 30)); assert.equal(validatePool(dup, { minPool: 60 }).ok, false);
});

test('quota: top-down enforcement near-exact on full pool (B26 wired to publish)', async () => {
  const { enforceQuotas, QUOTA, TIERS } = await import('../tgcloud/lib/rarity.js');
  const rows = Array.from({ length: 1000 }, (_, i) => ({ nsfw_source: 0, rarity_score: i, rarity: 'MYTHICAL' }));
  enforceQuotas(rows);
  for (const t of TIERS) { const c = rows.filter(r => r.rarity === t).length; assert.equal(c, Math.max(t === 'MYTHICAL' ? 1 : 0, Math.floor(1000 * QUOTA[t]))); }
});

test('publish: version swap is atomic; old active untouched until validation passes; poolReport', async () => {
  const { publishPool } = await import('../tgcloud/lib/pool/publish.js');
  const d = memDb();
  await d.run('CREATE TABLE playable_characters(id TEXT PRIMARY KEY, name TEXT, name_norm TEXT, series TEXT, form TEXT, rarity TEXT, strength INTEGER, speed INTEGER, abilities INTEGER, iq INTEGER, durability INTEGER, total INTEGER, average REAL, image_url TEXT, telegram_file_id TEXT, anilist_id INTEGER, jikan_mal_id INTEGER, kitsu_id TEXT, source_quality TEXT, original_rarity_label TEXT, evaluation_status TEXT, evaluation_version TEXT, nsfw_source INTEGER DEFAULT 0, frozen INTEGER DEFAULT 1, source_character_id TEXT, loaded_at INTEGER, ruleset_version TEXT, pool_version TEXT DEFAULT "current", playable INTEGER DEFAULT 1)');
  await d.run("CREATE TABLE pool_meta(key TEXT PRIMARY KEY, value TEXT)");
  await d.run("INSERT INTO pool_meta(key,value) VALUES ('active_version','v1')");
  const bad = Array.from({ length: 60 }, (_, i) => mk(i, { strength: 32, speed: 32, abilities: 32, iq: 34, durability: 32 }));
  const r1 = await publishPool(d, { version: 'v2', rows: bad }); assert.equal(r1.ok, false);
  assert.equal((await d.get("SELECT value FROM pool_meta WHERE key='active_version'")).value, 'v1');
  const tiers = ['MYTHICAL', 'LEGENDARY', 'EPIC', 'RARE', 'UNCOMMON', 'COMMON'];
  const good = Array.from({ length: 60 }, (_, i) => mk(i, { rarity: tiers[Math.min(5, Math.floor(i / 10))] }));
  const r2 = await publishPool(d, { version: 'v2', rows: good }); assert.equal(r2.ok, true);
  assert.equal((await d.get("SELECT value FROM pool_meta WHERE key='active_version'")).value, 'v2');
  assert.equal(Number((await d.get("SELECT COUNT(*) c FROM playable_characters WHERE pool_version='v2'")).c), 60);
  const { poolReport } = await import('../tgcloud/lib/pool/report.js');
  const rep = await poolReport(d);
  assert.equal(rep.min_pool_ok, true); assert.equal(rep.total, 60); assert.ok(rep.tier_counts); assert.ok(rep.per_stat);
});

test('seeds: JSON seed file is versioned, flagged seed + needs_human_review, >=MIN_POOL, not official', async () => {
  const { readFileSync } = await import('node:fs');
  const seeds = JSON.parse(readFileSync(new URL('../seeds/characters.json', import.meta.url), 'utf8'));
  assert.ok(seeds.rows.length >= 60);
  assert.ok(seeds.rows.every(r => r.evaluation_status === 'seed' && r.needs_human_review === 1 && r.not_official === true));
  assert.ok(seeds.rows.every(r => STATS.every(k => Number.isInteger(r.stats[k]) && r.stats[k] >= 0 && r.stats[k] <= 100)));
  assert.ok(new Set(seeds.rows.map(r => r.id)).size === seeds.rows.length);
});
