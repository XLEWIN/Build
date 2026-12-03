// `npx tgcloud run endpoints/percentile '{}'` — recompute percentile across full pool.
import { percentile } from '../lib/import-all.js';
export default async function () { return await percentile(); }
