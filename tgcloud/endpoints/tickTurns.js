// PHASE 2 scheduled/lazy tick. NO setTimeout; invoked by CLI/cron if available + on every handler event.
import { api, db } from 'sdk';
import { requireAdmin } from '../lib/auth.js';
import { sweepDue } from '../lib/engine/store.js';
import { sendOutboxItem } from '../lib/render/statePanel.js';
import { getState, flush, releaseLocks, setTgRetry, apply } from '../lib/engine/store.js';
import { TERMINAL } from '../lib/engine/constants.js';
import { policyContext } from '../lib/engine/policy.js';

export default async function (input = {}, ctx = {}) {
  const _auth = requireAdmin(ctx); if (!_auth.ok) return { ok: false, reason: 'not_admin' };
  const pctx = { ...(await policyContext(db)), persistRetry: (chatId, until) => setTgRetry(db, chatId, until) };
  const out = await sweepDue(db, undefined, Math.min(5, +(input.limit ?? 5)), null, pctx);
  for (const r of out) {
    const f = await flush(db, r.match_id, async (item, s, c) => sendOutboxItem(s, item, c), undefined, pctx);
    if (f.blocked) { await apply(db, r.match_id, { type: 'BLOCKED' }, Date.now() / 1000, pctx); await releaseLocks(db, r.match_id); }
    else if (TERMINAL.has(r.status)) await releaseLocks(db, r.match_id);
  }
  return { swept: out.length, results: out };
}
