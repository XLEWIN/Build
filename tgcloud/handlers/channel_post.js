// PHASE 7 Path B — Telegram Serverless handler `channel_post`. Only signed heartbeat in a verified private channel.
// Verify chat id + HMAC (HEARTBEAT_CHAT_ID/HEARTBEAT_SECRET via pool_meta; no process.env on tgcloud; never printed); ignore everything else; safe no-op.
// NOTE: live `channel_post` routing via a second bot is UNVERIFIED here (§2.1 probe not captured). Path A is the default.
import { api, db } from 'sdk';
import { apply, flush, setTgRetry, getState } from '../lib/engine/store.js';
import { sendOutboxItem } from '../lib/render/statePanel.js';
import { parseHeartbeat, verify } from '../lib/heartbeat.js';
import { policyContext } from '../lib/engine/policy.js';
import { sql } from 'sdk/db';

async function readCfg(db, envKey, metaKey) {
  try { if (globalThis.process?.env?.[envKey]) return String(globalThis.process.env[envKey]); } catch {}
  try { const r = await db.get(sql`SELECT value FROM pool_meta WHERE key=${metaKey}`); return r?.value ? String(r.value) : ''; } catch { return ''; }
}

export default async function (message, ctx = {}) {
  try {
    const chatId = String(message?.chat?.id ?? '');
    const allowedChat = await readCfg(db, 'HEARTBEAT_CHAT_ID', 'hb_chat');     // env if present; else pool_meta (set via CLI; not in source)
    const secret = await readCfg(db, 'HEARTBEAT_SECRET', 'hb_secret');
    if (!allowedChat || chatId !== allowedChat) return { accepted: false, reason: 'chat' };
    const hb = parseHeartbeat(message?.text); if (!hb) return { accepted: false, reason: 'format' };
    if (!secret || !(await verify(secret, `${hb.matchId}|${hb.turnId}|${hb.kind}`, hb.sig))) return { accepted: false, reason: 'hmac' };
    try {
      const pctx = { ...(await policyContext(db)), persistRetry: (c, u) => setTgRetry(db, c, u) };
      const r = await apply(db, hb.matchId, null, Date.now() / 1000, pctx);
      if (r.ok) {
        const s = await getState(db, hb.matchId);
        await flush(db, hb.matchId, async (item, st, c) => sendOutboxItem(st, item, c), undefined, pctx);
      }
      return { accepted: true, applied: !!r.ok };
    } catch { return { accepted: true, applied: false }; }   // no match / db error -> safe no-op
  } catch { return { accepted: false, reason: 'error' }; }
}
