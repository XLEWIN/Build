// Restart/reboot/big-update READY hook. Rebuild safe-to-play pool THEN proceed; chunked; never block/fabricate; fallback.
// HONEST on Telegram Serverless: stateless V8 + no persistent process + no startup event + no `setTimeout` + no background.
// So "on restart" can't run a Node startup() automatically or hold in-memory cache across invocations. Instead:
//   - rebuild `playable_characters` cache via chunked `preloadChunk`/`preloadPlayableCharacters`
//   - invoke on: `npx tgcloud push` (then migrate + `endpoints/preload`), `npx tgcloud run endpoints/preload`,
//     scheduled external cron (`tgcloud-cron`-style) + `endpoints/tickTurns`, first event `ensureReady`, after import + ruleset bump.
//   - per-invocation memo + fallback to `characters`; match-time reads cache; not recomputed per `/build`.
import { preloadChunk, preloadPlayableCharacters, playableCount } from './character/promote.js';
import { recoverOverdueTurns } from './match/match.js';

let didReady = false;   // per-invocation memo only (NOT cross-restart state; DB is source of truth)

export async function ensureReady(db, opts = {}) {
  if (didReady && !opts.force) return { ok: true, already: true, playable: await playableCount(db).catch(() => 0) };
  didReady = true;
  let preload = null; let recovered = 0;
  try {
    // chunked rebuild (bounded); single-chunk here + full via endpoint/scheduler; don't block start; don't require full to play
    preload = await preloadChunk(db, { chunkSize: opts.chunkSize ?? 200, rebuild: opts.rebuild ?? true, requireFrozen: opts.requireFrozen !== false });
  } catch (e) { preload = { ok: false, reason: 'preload_failed', error: String(e?.message || e) }; console.error(JSON.stringify({ kind: 'build', category: 'preload', ...preload })); }
  try { recovered = (await recoverOverdueTurns(db)).length; } catch {}
  const playable = await playableCount(db).catch(() => 0);
  return { ok: playable > 0 || preload?.ok, playable, preload, recovered };
}

// explicit full chunked rebuild (called by endpoint; separate invocation; not per match)
export async function rebuildPlayable(db, opts = {}) { return await preloadPlayableCharacters(db, { chunkSize: opts.chunkSize ?? 200, ...opts }); }
