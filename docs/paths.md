# Phase 7 — Timing paths (honest)

## Path A (DEFAULT, implemented Phase 2/3/4)
Telegram Serverless has **no `setTimeout`, no background, no cron, no persistent timer** (probe-verified: `typeof setTimeout === 'undefined'`).
- Persisted **absolute `deadline`** + `warned_10/5` + `auto_locked` + **frozen at `deadline-3`**.
- `resolveDue` pure lazy resolution **first on every handler call**; `sweepDue(limit<=5)` bounded.
- `endpoints/tickTurns` invoked by CLI/cron **if available**; on every `message`/`callback_query`.
- Warnings + auto-lock are best-effort without a scheduler; **hard-deadline fallback recovers overdue on next event**; no extra 3s after cutoff; no double commit.
- **NOT claiming real-time 10/5/3s** on bare tgcloud.

## Path B (OPTIONAL heartbeat, scaffolded, NOT live-verified)
Requires §2.1 probe NOT captured here: **private channel + add bot as admin + second bot token + live `handlers/channel_post.js` routing.** (Capabilities list `channel_post` but live routing unconfirmed; probe `npx tgcloud run handlers/channel_post '<json5>'` only tests my handler, not Telegram routing.)
- `handlers/channel_post.js`: verify `chat_id == HEARTBEAT_CHAT_ID` + **HMAC-SHA-256** (`HEARTBEAT_SECRET`; `crypto.subtle`); then `apply(...null...)` + `flush`. Safe no-op. Secret via `pool_meta` (CLI-set; **no `process.env` on tgcloud** — probed `process_available:false`; `readCfg` falls back safely); **never printed/committed**.
- `lib/heartbeat.js`: `hmac`/`verify`; `scheduleWakeups` → **exactly 3 wake-ups/turn** (warn10, warn5, lock at deadline-3); **NEVER 1-2s polling** (Telegram ≈1msg/s/chat, ~20/min/group, 429 retry_after); warnings are panel edits.
- `scripts/heartbeat-scheduler.mjs`: off-platform exact one-shot delivery via **second bot token**; recommended backends **Cloudflare Durable Object `setAlarm`, delayed queue, or CLI cron**.
- `probe.js` measures `crypto.subtle` + `crypto.randomUUID` + `crypto.getRandomValues` + `process.env`. **PROBED LIVE: `crypto.subtle` object + `crypto_hmac_sample:true` (HMAC-SHA-256 works); `process_available:false`.**
- If probe fails → **stay on Path A**; never claim continuous timer.

## Path C (SCOPED ONLY; not chosen; not implemented)
Only if **exact live 30/10/5/3s countdown is a hard requirement AND Path B fails**:
- **Cloudflare Workers + one Durable Object per match** (single-threaded ⇒ no races; **`setAlarm()`** exact timers; persisted SQLite in DO; 3 wake-ups not needed—can tick inside object) + **grammY** webhook.
- OR run the existing **Python aiogram** `/build` (`tgcloud-app/legacy/bot`, real `asyncio` + persistent FSM + `recover_active_matches`) on a small always-on VM. **aiogram cannot run on tgcloud** (JS-only). 
- Keep `lib/engine/*` **framework-free pure** (they are) so porting is cheap; `store.js` swaps the `sdk` SQLite for `DurableObject` storage.

## Gate
**G5** real Telegram live checklist remains separate; Path B/C not verified live here.
