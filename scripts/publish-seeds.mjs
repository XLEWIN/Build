// PHASE 6 — off-platform publisher: reads versioned seed JSON and pushes a validated pool via the admin CLI endpoint.
// No filesystem/network inside the isolate; TGCLOUD_TOKEN read from env and never printed.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const seeds = JSON.parse(readFileSync(new URL('../seeds/characters.json', import.meta.url), 'utf8'));
const version = process.argv[2] || 'seed-v1';
const rows = seeds.rows.map(r => ({ ...r,
  strength: r.stats.strength, speed: r.stats.speed, abilities: r.stats.abilities, iq: r.stats.iq, durability: r.stats.durability }));
const payload = JSON.stringify({ version, rows });
const out = execFileSync('./node_modules/.bin/tgcloud.cmd', ['run', 'endpoints/poolPublish', payload], { encoding: 'utf8', env: { ...process.env }, stdio: ['ignore', 'pipe', 'ignore'], shell: true });
console.log(out.trim().split('\n').filter(l => l.startsWith('< ')).join('\n') || out.trim());
