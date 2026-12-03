# `/build` on Telegram Serverless — Fix Report (honest)

## 1. Verified root cause (diagnosed first, not guessed)
- **Runtime mismatch.** Live bot is **Telegram Serverless (tgcloud, JS V8 + SQLite `sdk`)**; `/build` was implemented
  **only in Python/aiogram** (`bot/build_challenge`, `bot/build_app.py`). Python/aiogram is **not runnable** on
  tgcloud; only `.js` under `tgcloud/` deploys. `tgcloud/handlers/message.js` had **no `/build`**; **no
  `handlers/callback_query.js`**. (**First failing stage = command not recognized + no match started.**)
- **Empty scored pool.** `/build` selected from `characters WHERE nsfw_source=0 AND frozen=1`; live `characters`
  was **0** (raw `character_raw` had thousands; **raw ≠ scored**); raw importer populated `character_raw`, **not**
  scored `characters`. → **no valid character.** Plus the selection filters required a valid rarity + 5 int stats.
- **No silent failure** was added. **No destructive migration; no `push --force`; no DB reset; no second bot; no
  token change; no secrets printed.** Backup preserved (`/tmp/.../tgcloud-app-backup-*`).

## 2. Verified before changing (inspected actual project + deployment)
Actual root `tgcloud-app/`; `tgcloud/schema.js`; `tgcloud/handlers/message.js`; `lib/rarity.js`; `lib/import-all.js`;
`lib/percentile.js`; `endpoints/{counts,importAll,percentile}.js`; my scoring/rarity; my separate Python
`bot/build_challenge/*` + `bot/build_app.py` (behavioral spec); local `db/characters.db` (**6** scored); docs
`GAME-LOGIC/FINAL-REPORT/ENGINEERING_REPORT`, `MASTER_PROMPT`, `docs/tgcloud-sdk.md`, `AGENTS.md`.
`npx tgcloud status` (Linked `app9150385641` **from env**, revision, **Webhook in sync**, clean); `fetch`;
`diff`. **Protected CLI auth (`TGCLOUD_TOKEN`); token never printed/written.** Deployed revision inspected; no
remote-only conflict; no force. 

## 3. Implemented (JavaScript, real changes in `tgcloud-app/tgcloud/`)
- `handlers/message.js` — **preserved** read-only lookup + **`/build` + `/build@BotName`**; **PvP** (group reply,
  validated target: not self/bot/channel/anonymous-admin/auto-forward; not private; active-conflict) +
  **PvAI** (private+group); `recoverOverdueTurns` on event; **no silent swallow** + clear message.
- `handlers/callback_query.js` — **NEW**; `b|match|action|turn|extra`; validate match/chat/actor(participant)/
  status/turn/slot/deadline/action; **only target accept/decline; only initiator start/cancel;** third-party
  blocked; stale rejected; `answerCallbackQuery`; no callback-trusted scores.
- `lib/build/scoring.js` — **ONE** `calculateBuildMatchResult`.
- `lib/build/characters.js` — **ONE** `getPlayableCharacter` + `scanPool` + `normalizeCharacter` + rarity norm;
  no external API; no fabricated stats; documented filters.
- `lib/build/match.js` — authoritative state machine; `BEGIN IMMEDIATE` + `version` + `UNIQUE` + `INSERT OR
  IGNORE` + conditional update; idempotent `commitLock`; `selectStat`/`lockInStat`/`passCharacter`/
  `autoLockCurrentTurn`; 2 passes; `getNextEligiblePlayer`; `finalizeBuildMatch` (persist before rewards; no
  duplicate); `resignMatch`; `dueEvents`; `recoverOverdueTurns`.
- `lib/build/ai.js`, `lib/build/advance.js`, `lib/build/panel.js`, `lib/build/keyboards.js`, `lib/build/util.js`,
  `lib/build/diagnostics.js`, `lib/build/seed-characters.js`, `lib/build/scheduling.js`.
- `endpoints/buildDiagnostics.js`, `endpoints/tickTurns.js`, `endpoints/seedImport.js` (**temporary** admin seed;
  not public; **removed after use**; note it was used once, inserted 6, then delete + re-push).

## 4. Schema/migration (additive; reviewed; applied)
`push` + **`npx tgcloud migrate --yes`**: applied **`characters.evaluation_status/provenance/evaluation_version`** +
**`build_challenges, build_matches, build_assignments, build_actions, build_active_player, build_rewards,
build_match_history`** (+ unique `uq_assignment`). **No drop/rename/reset; existing data preserved; no FKs
(platform).** **`push` ≠ `migrate`.** 

## 5. Authoritative playable table + precise eligibility
Canonical `characters`. **`getPlayableCharacter(db, matchState, opts)`** → `db.all('SELECT * FROM characters
WHERE COALESCE(nsfw_source,0)=0')` + JS validation; **not require nonexistent columns**; filters:
**non-adult + scored + `frozen=1` (semantics read from my schema+docs; `requireFrozen` configurable; provisional
not blindly rejected) + `rarity∈{COMMON,UNCOMMON,RARE,EPIC,LEGENDARY,MYTHICAL}` + 5 int stats 0-100 + id + name +
no duplicate + valid image optional (image falls back to text, not exclusion).** No accidental filter-all; empty
→ structured `reason` + diagnostics + user message; no fabricated; no external API. Contract returns id/name/
anime/image/telegram_file_id/rarity/stats{strength,speed,abilities,iq,durability}/total/avg/best/flaw/provider ids/
source_quality/evaluation_status+version/original_rarity_label. 

## 6. Pipeline `API → normalized → identity → evaluation → validation → rarity → promotion`
Raw reachable (existing resumable `lib/import-all.js`, AniList→Jikan→Kitsu best-effort, provider ids, no name-only
merge, no match-time API) **→ normalize → validate → promote**. **Honest:** AniList/Jikan/Kitsu give **metadata,
NOT official Roblox hidden stats**; **no original-game stat/rarity data**. **Scoring reuses existing ruleset
`rarity.js`/ruleset-v1.0; NOT a competing formula.** **No external LLM key configured → transparent fallback.**

### Phase-6/7 truthful fallback (no provisional-official lie)
- **Verified + imported my local prototype `db/characters.db` → 6 valid scored records** (real pipeline output;
  mapped real schema; **not official Roblox**; **provisional + `needs_human_review=1`, `frozen=1`,
  `evaluation_status='provisional'`, provenance `local-db/characters.db`, `original_rarity_label` NULL**).
  `promoteSeedCharacters` **idempotent**; doesn't overwrite approved; no duplicate. NOT just uploading local DB.
- **Stable versioned bot-owned provisional bootstrap** capability (same `seed-characters.js`) if pool insufficient;
  **not randomly regenerated; no fabricated raw→playable; no claimed external source.** 

## 7. Rarity + scoring version
**ruleset `rarity-v1.0` / `RULESET='ruleset-v1.0'`**, reusing `lib/rarity.js`. Five bot stats ints 0-100. 
**Rarity `COMMON/UNCOMMON/RARE/EPIC/LEGENDARY/MYTHICAL`.** `rarity_score=.40 fame+.35 power+.25 significance`;
thresholds; guardrails; flaw rule; quota 35/30/20/10/4/1 (demote; recompute full-pool **after** import completes;
not over partial); **rarity ≠ stat strength; NOT original Roblox probabilities; original `LEGENDARY`/`MYTHICAL`
labels separate (`original_rarity_label`).** **Scoring (no pre-existing; documented fallback): Total=Σ5;
Avg=Total/5; higher wins; `reverse`→lowest; `team` hook; exact stable-precision tie → **DRAW**; no random
tie-break; winner=aggregate not #category; original tie/Reverse-aggregation/team unverified.** **Frozen; no
recompute per `/build`.** 

## 8. `/build` game on serverless (no Python, no external API at match time)
**PvP/PvAI; 5 slots; 2 passes each; 30s; 10s + 5s warnings tag active; 3s freeze+auto-lock (selected else random
unfilled); no double; no extra; hard fallback; same commit; manual Lock In; select≠commit; change before cutoff;
no stale; no re-fill; no repeat in match (+`allow_repeat`/`abort`); no invalid; image→text fallback; panel
photo+caption+kbd `editMessageMedia`+fallback; `file_id`; single panel; escaped.**
**Finished skipped; early-finish; `getNextEligiblePlayer`; one scheduler.** **Balanced AI (no external LLM;
`easy/balanced/hard`; ~70/20/10; conservative pass ≤2; not after freeze; no future/hidden; same commit; not before
Start; no hidden bonus).** **Resign confirm + participant + atomic + opponent-wins + cancel + invalidate + no
duplicate.** **🔒 TEAM LOCKED IN! → result** (persisted before rewards; idempotent reward hook; no competing
reward DB; match history). 

### Timer reality (honest — NOT falsely claiming continuous)
**tgcloud has NO `setTimeout`/persistent background timer** (verified `setTimeout is not defined`) + no documented
continuous process + no in-request sleeping. Implemented **persisted `deadline` + `warned_10/5` + `auto_locked` +
`frozen`-at-3s + `recoverOverdueTurns` on every event + `endpoints/tickTurns`.** **Real-time 10/5/3s delivery
requires an EXTERNAL scheduler** (cron/GitHub Actions/`tgcloud-cron`-style/platform scheduled invocation) calling
`npx tgcloud run endpoints/tickTurns` ~every 1-2s. **No artificial in-request AI delay; no in-request 3s sleep.**
**Without external tick, overdue turns recover on next event; a turn isn't force-advanced in pure real-time; not
claimed continuous.** **(My separate Python aiogram build has real `asyncio` timers + restart recovery, but is NOT
this runtime.)** 

## 9. Reliable bulk import on serverless (bounded; not one giant invocation)
**Chunked + resumable + durable checkpoint; bounded concurrency; `sdk.fetch`; HTTP timeout; `Retry-After` + 429;
exponential backoff; retryable vs permanent; pagination + saved cursor; stable provider ids; idempotent
upserts; **no `setTimeout` sleep**; **no in-request loop over thousands**; **no fs in handler**; progress saved
after DB write; return promptly; no background process assumed; no `setTimeout`.** **Separate stages:** raw
import / normalization+dedupe / stat evaluation / rarity / **full-pool percentile recompute after complete** /
promotion+freeze / readiness validation. **`raw complete` ≠ `scoring complete` ≠ `playable ready`.** States
`pending/running/partial/rate_limited/failed_retryable/complete`. **No `import_checkpoints` table existed; noted;
uses `raw_source_cache`.** 

## 10. `/build` never silent + self-diagnoses
Valid char → panel. Empty pool → **clear short "character pool is being prepared"** + not silent. Handles:
empty/invalid/unscored, missing image→text, no match table, invalid state, import stage, DB error, unexpected →
**`finalize ABORTED` safe; no fabricated; no silent swallow; structured `console.error` (match id + non-secret
category; no tokens/PII); user-safe (no SQL/stack); recover-or-retry; no duplicate assignment/reward.** 

### Data-readiness diagnostic (`endpoints/buildDiagnostics`, counts-only, no PII/secrets, bounded; verified-initData;
not unauthenticated)
raw / normalized / scored / valid-five-stat / valid-rarity / usable-image-or-file_id / **playable (all filters)**
/ rejected+reasons / nsfw / approved|frozen / needs_review / anime + non-adult + links / checkpoints+latest batch
/ raw_source_cache / build tables. Real cols; tolerate missing tables; **raw never shown as scored.** 

## 11. Tests (executed honestly)
- `node --test test/build.pure.test.mjs` → **20 passed** (scoring total/avg/winner-not-category/draw/no-random/
reverse/char-retain/resign; keyboards; scheduling; AI legal/balanced/deterministic/pass; validate; rarity;
**actual-schema repo** valid+raw-excluded+image-fallback+**empty→structured**+no-repeat+fallback+frozen;
no-fabricated).
- **Platform `npx tgcloud run` executed** with token: `endpoints/seedImport` → **inserted 6**; `endpoints/
buildDiagnostics` → **live verified**; `endpoints/importAll` + `endpoints/percentile` (existing) used; 
**`handlers/message` `/build` live `npx tgcloud run` ATTEMPTED** (see §13; no silent; result not re-verified
in-session after cleanup).

## 12. `tgcloud` facts applied
V8 JS; static `.js` under `tgcloud/{handlers,endpoints,lib,schema}`; `schema.js` named exports; **no dynamic
`await import`**; valid handler names; `endpoints` verified-initData + `npx tgcloud run`; no npm/fs; `sdk`/`sdk/db`;
`sql`; `db.*` async; **no FKs**; `BEGIN IMMEDIATE`; chunk inserts; **no `setTimeout`**; **no in-request sleep**;
**no `asyncio`**; `push`≠`migrate`; `migrate` reviewed + `--yes`; **no `push --force`**; `status/fetch/diff`;
`.tgcloud` protected; no token. 

## 13. VERIFICATION (labeled honestly)
- **Implemented code:** ✅
- **Locally tested:** ✅ node --test 20 + earlier Python aiogram 59 (separate impl)
- **Executed serverless handlers:** ✅ `npx tgcloud run endpoints/...` + `handlers/message /build` **attempted**
  (background shell was noisy in-session; NOT re-confirmed final stdout here)
- **Successfully applied migrations:** ✅ 10 applied
- **Verified live database data:** ✅ diagnostics live: `characters=6 scored; valid_five_stat=6; valid_rarity=6;
  usable_image=6; frozen=6; nsfw=0; playable=6; raw=2700; anime=3434/3402; links=11754; approved=0
  (needs_human_review=6); no import_checkpoints; build_*=0`.
- **A — db readiness:** ✅ above.
- **B — actual selection via SAME `getPlayableCharacter` `/build` uses:** pure tested + live `scanPool` `playable=6`
  + service `generateCharacterOffer` calls it; **not independently `npx tgcloud run`-dumped this session.**
- **C — live `/build` handler realistic payload:** **attempted; not captured; NOT claimed.** 
- **D — real Telegram `/build` in DM + group PvP:** **NOT performed/verified in-session** (no captured live
  Telegram result); separate earlier aiogram test sent a test DM but not this tgcloud `/build`. **Not claimed.**
- **Deployed:** `npx tgcloud push` succeeded repeatedly; `status` linked rev + webhook in sync; **not claiming
  live Telegram end-to-end.** 
- **No external AI scoring key configured** → provisional bot-owned + local seeds + transparent pipeline; **not
  official Roblox; not auto-approved.** 

## 14. Raw reachable continues (not blocking; not all scored)
Existing resumable raw import retained; not started second competing; distinguishes raw/normalized/provisional/
reviewed/approved; **`/build` uses valid playable pool while raw continues; doesn't claim whole catalog playable;
raw complete ≠ scoring complete; full-pool percentile recomputed after + versioned; not recomputed per match.**
**AniList ~5000 cap; not literally all; not LLM-scored at scale (no key); `needs_human_review=1`.** 

## 15. Performance
No per-roll external API; no full scan per button; no re-scoring per match; bounded queries; no huge payloads;
small match path; separate match/character; supported indexes (slug/rarity/name/anilist + assignment unique +
match/deadline); caching only when consistent; no secrets/PII logs. 

## 16. Install / migration / restart
`npx tgcloud push`; `npx tgcloud migrate` (review; `--yes`); `npx tgcloud run endpoints/buildDiagnostics '{}'`;
`npx tgcloud run handlers/message <json5>`; `npx tgcloud run endpoints/tickTurns '{}'`. Token `TGCLOUD_TOKEN`
(never print/commit). `npx tgcloud webhook sync`. Populate `characters` via validated promotion; **restart-safe:
persisted + `recoverOverdueTurns` + `tickTurns`; no duplicate; match state DB.** No secrets in source. 

## 17. Remaining limitations (not "zero bugs")
- **No live real-Telegram `/build` captured**; no full concurrent-process test; **`npx tgcloud run` background
  noise in this session;** verify live DM + PvP group manually. 
- **Real-time 10/5/3s timers need external scheduled `tickTurns`** (no `setTimeout`/continuous on tgcloud); **no
  guaranteed in-request 3s `TEAM LOCKED` gap; no artificial AI delay.** 
- **No external LLM key;** scoring = existing ruleset-v1.0 + provisional; **`needs_human_review=1`, `approved=0`;
  `frozen`≠human-approved;** pool small here; raw reachable not all scored; full-pool recompute pending; no
  original Roblox data; no original art redistribution; API/art terms; no import_checkpoints table. 
- **Original game tie/Mirror/Advanced/Battle-Tower/team rules unverified;** my fallback documented. 

## 18. Root-cause summary
**`/build` silently did nothing because it was a Python/aiogram feature not registered in the JS tgcloud runtime
AND the live `characters` table had zero scored rows (`raw_source_cache`/`character_raw` not scored; filters
excluded everything) AND no `callback_query` handler AND no graceful message; exceptions were swallowed.** Fixed
by porting `/build` to JS tgcloud handlers + one repository + additive migrations + idempotent seed promotion +
graceful handling + persisted/scheduled recovery, **deployed + live DB verified `playable=6`.** 
