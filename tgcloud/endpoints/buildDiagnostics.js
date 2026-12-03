// `npx tgcloud run endpoints/buildDiagnostics '{}'`. Data-readiness. Counts only; no secrets/PII; no giant payloads.
// Mini App calls need verified initData (401); external can't read. (No existing admin infra; counts-only.)
import { db } from 'sdk';
import { dataReadiness } from '../lib/diagnostics.js';
export default async function () { return await dataReadiness(db); }
