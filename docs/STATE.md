# BuildAnimeBot — VERIFIED STATE (Phase 8; tested facts only; nothing unverified claimed)

## Runtime / platform (PROBED live `endpoints/probe` + `docs/tgcloud-sdk.md` + `docs/limits.json` + `docs/paths.md`)
- **Telegram Serverless (tgcloud `@tgcloud/cli`), JavaScript V8 isolate + built-in SQLite `sdk`.** Not AWS; not Python on live bot; aiogram can't run here. Static `.js` under `tgcloud/{schema.js,lib/,handlers/,endpoints/}`; `.js`-extension imports; `sdk`/`sdk/db`; `sql`; no npm/fs; no dynamic `await import`.
- **No `setTimeout`/`setInterval`/`queueMicrotask`/`performance`/`structuredClone`.** **No background, no `setTimeout`-persistent timer, no explicit `BEGIN/COMMIT/ROLLBACK` ("not authorized"), no multi-statement transactions, no FKs.** No memory between invocations; no `process.env` / `process_available:false`. 30 MB cap; `json_each`; SQLite `percent_rank`; `crypto.randomUUID`,`crypto.getRandomValues`,`crypto.subtle` (HMAC works). `sdk.fetch`. 
- `npx tgcloud push` ≠ `migrate`; reviewed additive migrations; **no `push --force`, no DB reset, no manual drops (`.deprecated`); secrets never printed/committed.** `ADMIN_IDS`; CLI `--ctx`; verified-initData endpoints.

## `/build` engine (implemented; 49/49 tests; lib/engine ≥90% line)
- Pure reducer `lib/engine/reduce.js`; `resolveDue`; single-row **CAS**; **outbox**; locks+expires; `processed_updates`; `rate_limit`; `sweepDue(≤5)`; `tg_retry`.
- 5 slots; 2 passes; 30s; **warn10/warn5; 3s freeze+auto-lock; no double; no stale; no extra; AFK→TIMEOUT_FORFEIT; no in-request sleep; no `setTimeout`.**
- **Judge pure integer**; total=Σ5; avg=total/5 (no rounding); higher wins; reverse→lowest; exact tie→**DRAW**; `category_wins` optional; **NO_CONTEST**; **RESIGNED/TIMEOUT_FORFEIT**; no PvP LLM; no random tie; write-once; GAME-LOGIC examples pass.
- **AI DP optimal-stopping** + τ; offline; no LLM; no hidden info; `policy` cached `pool_meta`.
- **CSPRNG per-match decks (8 distinct); pool versioned + `evaluation_status`-filtered; matches snapshot.**
- **PvP/PvAI; stale/actor/chat/turn checks; only target/initiator; `is_bot` only.**
- Telegram I/O `lib/tg.js` recoveries; `answerCallbackQuery`; caption ≤900 + escape; `tgSafe`; `NO_CONTEST` on 403; `retry_after`.
- No reward/leaderboard/currency was invented; match history persisted (`build_match_history`); rewards hook idempotent.

## Character database (authoritative `playable_characters`, version `seed-v1`)
- **60 safe-to-play** (`evaluation_status='seed'`, frozen, nsfw=0, 5 ints 0-100); **`MIN_POOL=60`.**
- **Bot-owned provisional; NOT official Roblox; not canon-verified; not LLM-verified; `needs_human_review=1`.**
- Tiers `COMMON/UNCOMMON/RARE/EPIC/LEGENDARY/MYTHICAL`; `rarity_score=.40fame+.35power+.25sig`; top-down quota **21/18/12/6/2/1**; not original Roblox odds; rarity≠stats.
- Rarity 6-tier beyond original 2 labels is **bot-owned**; original `LEGENDARY`/`MYTHICAL` label separate.
- **Raw reachable NOT playable** (`character_raw` ~2700; `character_anime`; `anime` 3434/3402). B06 placeholder promotion removed.
- Original-game scoring facts (GAME-LOGIC.md): original tie/Reverse/grades **unverified**; bot defines own.

## Ingest (Phase 5, captured)
AniList-paced; 429 Retry-After; resumable; idempotent; NSFW-OR-all; sanitized; provider identity; percentile percent_rank; `uq_ca`. No external API at match time. Jikan/Kitsu not executed. LLM evaluator not executed (no key).

## Gates (Phase 8, captured)
- **G1** `node --import ./test/harness/register.mjs --test test/*.test.mjs` → **49/49**. Coverage `--experimental-test-coverage` → **`lib/engine` line%: reduce 95.14, store 98.85, judge 100, policy 100, ai 98.65, state 97.92, constants 100 ≥90**; `all files` 82.60.
- **G2** chaos + 1000-match soak → 0 stuck / 0 duplicate.
- **G3** ingest fixtures + live 2-page smoke + idempotent re-run (Phase 5 captured).
- **G4** `endpoints/poolReport` live captured (above); `npx tgcloud status` in sync.
- **G5** **UNVERIFIED LIVE** — no real-Telegram captured checklist (see below). 
- **G6** `docs/limits.json`; this file; old contradictory reports superseded (not deleted).

## G5 LIVE CHECKLIST (NOT VERIFIED HERE — would require real accounts; no secrets)
DM PvAI full match; group PvP two real accounts accept/decline; select/lock/pass; double-tap; resign; AFK→claim-timeout; restart-free `tickTurns` recovery; result once; no silent; no duplicate. Only synthetic `npx tgcloud run handlers/*` + `endpoints/*` + real messages in earlier phases were captured; **not a real user-button / two-account test.**

## Paths / timing
Path A default; Path B optional scaffold (UNVERIFIED `channel_post` live; `crypto.subtle` HMAC probed live); Path C scoped. `docs/paths.md`.

## Legal / honesty
Bot-owned data; NOT official Roblox; NOT canon/LLM-verified; `needs_human_review=1`; no fabricated stats; no original art redistribution; art ownership; API/art ToS owner decision; no secrets. **`probe_t` is an ephemeral probe-scratch table not in schema (created only by `endpoints/probe`); not app data.**

## References
`ENGINEERING_REPORT.md`, `TGCLOUD_FIX_REPORT.md`, `GAME-LOGIC.md`, `FINAL-REPORT.md`, `MASTER_PROMPT` + task docs, `logs/ERRORS.md`. (Historical reports retained; `docs/STATE.md` is current tested state.)
