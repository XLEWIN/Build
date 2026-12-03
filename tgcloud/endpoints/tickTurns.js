// `npx tgcloud run endpoints/tickTurns '{}'`. Scheduled recovery + warnings + autolock + advance.
// NO in-memory timer; call periodically via EXTERNAL scheduler (cron/GitHub Actions/platform scheduled invocation).
// Safe to call repeatedly; idempotent. Honest limitation: real-time 10/5/3s require external ~1-2s cadence.
import { api, db } from 'sdk';
import { tickTurns } from '../lib/match/advance.js';
export default async function () { return await tickTurns(api, db, {}); }
