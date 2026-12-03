// PHASE 3 suites: judge properties (§4.3), rolls/CSPRNG (B07/B11), DP AI + difficulty dial (B33).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memDb } from './harness/sdk-shim.mjs';
import { STATS } from '../tgcloud/lib/engine/constants.js';

const build = (vals, pre = 'a') => Object.fromEntries(STATS.map((k, i) => [k, { value: vals[i], card: { id: pre + i, name: 'C' + i } }]));
const rng = (seed) => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };

// ---------- judge ----------
test('judge properties: swap, monotonic, ranges, reverse, determinism, NO_CONTEST', async () => {
  const { judge } = await import('../tgcloud/lib/engine/judge.js');
  const a = build([88, 34, 88, 87, 20]), b = build([50, 50, 50, 50, 50]);
  const r = judge(a, b), rs = judge(b, a);
  assert.equal(r.winner, 1); assert.equal(rs.winner, 2);
  for (const k of STATS) { const up = judge({ ...a, [k]: { ...a[k], value: Math.min(100, a[k].value + 1) } }, b); assert.ok(up.winner !== 2 || r.winner !== 1); }
  assert.ok(r.p1_total >= 0 && r.p1_total <= 500 && r.p2_total >= 0 && r.p2_total <= 500);
  assert.equal(judge(a, b, { reverse: true }).winner, 2);
  assert.deepEqual(judge(a, b), judge(a, b));
  assert.equal(judge({}, {}).outcome, 'NO_CONTEST');
  assert.equal(judge(build([1, 2, 3, 4, 5]), build([1, 2, 3, 4])).outcome, 'NO_CONTEST');
});

test('judge documented examples + exact average (no float rounding)', async () => {
  const { judge } = await import('../tgcloud/lib/engine/judge.js');
  const e = (v) => judge(build(v), build([0, 0, 0, 0, 0]));
  assert.equal(e([88, 34, 88, 87, 20]).p1_total, 317);
  assert.equal(e([88, 34, 88, 87, 20]).p1_average, 317 / 5);           // 63.4
  assert.equal(e([43, 66, 99, 92, 87]).p1_total, 387);
  assert.equal(e([43, 66, 99, 92, 87]).p1_average, 387 / 5);           // 77.4
  assert.equal(e([93, 92, 70, 68, 59]).p1_total, 382);
  const odd = e([100, 100, 100, 99, 15]);                              // total 414
  assert.equal(odd.p1_average, 414 / 5);                                // exact float; NO toFixed rounding
});

// ---------- rolls / CSPRNG ----------
test('rolls: CSPRNG seed source asserted; 1000 unique seeds; distinct decks; no repeats within deck', async () => {
  const { randomSeed, seedSource, dealDeck } = await import('../tgcloud/lib/character/deal.js');
  assert.equal(seedSource(), 'csprng');
  const seeds = new Set(Array.from({ length: 1000 }, () => randomSeed()));
  assert.equal(seeds.size, 1000);
  const d = memDb(); await d.run(`CREATE TABLE playable_characters(id TEXT PRIMARY KEY, name TEXT, series TEXT, rarity TEXT, strength INTEGER, speed INTEGER, abilities INTEGER, iq INTEGER, durability INTEGER, image_url TEXT, telegram_file_id TEXT, nsfw_source INTEGER DEFAULT 0, frozen INTEGER DEFAULT 1, pool_version TEXT, evaluation_status TEXT DEFAULT 'seed')`);
  for (let i = 0; i < 80; i++) await d.run('INSERT INTO playable_characters(id,name,series,rarity,strength,speed,abilities,iq,durability,nsfw_source,frozen,pool_version) VALUES (?,?,?,?,?,?,?,?,?,0,1,?)',
    ['c' + i, 'Char ' + i, 'S', 'COMMON', 50 + i % 30, 50 + i % 20, 60 - i % 10, 40 + i % 25, 55 + i % 15, 'current']);
  const decks = [];
  for (let i = 0; i < 20; i++) decks.push((await dealDeck(d, 8, { seed: randomSeed() })).map(c => c.id));
  for (const deck of decks) { assert.equal(deck.length, 8); assert.equal(new Set(deck).size, 8); }
  assert.ok(new Set(decks.map(x => x.join(','))).size >= 18);           // not identical across matches (B07)
});

// ---------- DP AI ----------
test('AI: buildPolicy + optimal argmax decision + softmax difficulty ordering (B33)', async () => {
  const { buildPolicy, aiChoose, simulateHeadToHead, TAU } = await import('../tgcloud/lib/engine/ai.js');
  const pool = Array.from({ length: 120 }, (_, i) => [30 + (i * 7) % 70, 40 + (i * 11) % 60, 20 + (i * 13) % 80, 25 + (i * 17) % 70, 35 + (i * 19) % 65]);
  const V = buildPolicy(pool, 2);
  assert.equal(V.length, 32); assert.equal(V[0].length, 3);
  const open = ['strength', 'speed', 'abilities'];
  const card = { stats: { strength: 90, speed: 50, abilities: 20, iq: 10, durability: 10 } };
  const opt = aiChoose({ V, card, openSlots: open, passes: 0, tau: 0, rng: rng(1) });
  assert.equal(opt.action, 'LOCK'); assert.equal(opt.stat, 'strength');
  const budget = TAU;
  const wins = {};
  for (const [name, tau] of Object.entries(budget)) {
    wins[name] = simulateHeadToHead(V, pool, tau, 0, 3000, rng(7));
  }
  assert.ok(wins.easy < wins.balanced && wins.balanced < wins.hard && wins.hard < wins.optimal,
    JSON.stringify(wins));
});
