// PHASE 2 scheduled/lazy tick. NO setTimeout; invoked by CLI/cron if available + on every handler event.
import { api, db } from 'sdk';
import { sweepDue } from '../lib/engine/store.js';
import { sendOutboxItem } from '../lib/render/statePanel.js';
import { getState, flush, releaseLocks } from '../lib/engine/store.js';
import { TERMINAL } from '../lib/engine/constants.js';
import { policyContext } from '../lib/engine/policy.js';

export default async function (input = {}) {
  const out = await sweepDue(db, undefined, Math.min(5, +(input.limit ?? 5)), null, await policyContext(db));
  for (const r of out) { await flush(db, r.match_id, async (item, s) => sendOutboxItem(s, item)); if (TERMINAL.has(r.status)) await releaseLocks(db, r.match_id); }
  return { swept: out.length, results: out };
}
