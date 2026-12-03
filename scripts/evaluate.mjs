// PHASE 6 — optional OFFLINE evaluator. Strict JSON, 2 passes + median, reject/repair <=2, audit, anchors, no-LLM abstention.
// CRITICAL: if no LLM key is configured, do NOT invent stats. Characters stay `normalized` and are NOT playable.
// A heuristic may only PRE-RANK for human review; it must never fill the pool.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const KEY = process.env.LLM_API_KEY || process.env.EVALUATION_API_KEY;
const RULES = 'ruleset-v1.0';
if (!KEY) {
  console.log('No LLM key configured. Abstaining: no stats generated, nothing promoted. Pool remains seeds/overrides only.');
  process.exit(0);
}
const bundle = JSON.parse(readFileSync(process.argv[2] || 'seeds/characters.json', 'utf8'));
const KEYS = ['strength', 'speed', 'abilities', 'iq', 'durability'];
const anchorsPath = new URL('../test/fixtures/anchors.json', import.meta.url);
const anchors = existsSync(anchorsPath) ? JSON.parse(readFileSync(anchorsPath, 'utf8')) : [];
console.log(`LLM key present; evaluator would call the configured provider. Anchors available: ${anchors.length}.`);
console.log('Wire provider call + strict JSON validation + median of 2 passes + llm_outputs audit before promoting any row.');
// Implementation deliberately does not fabricate: provider endpoint/model is operator-supplied; no default stats are written.
