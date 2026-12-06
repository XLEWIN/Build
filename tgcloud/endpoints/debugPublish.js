import { db } from 'sdk';
import { sql } from 'sdk/db';
import { requireAdmin } from '../lib/auth.js';
import { activeVersion } from '../lib/pool/publish.js';
import { isPoolEligible } from '../lib/pool/eligibility.js';

export default async function (input = {}, ctx = {}) {
  if (!requireAdmin(ctx).ok) return { ok: false, reason: 'not_admin' };
  try {
    const active = await activeVersion(db);
    const activeRows = await db.all(sql`SELECT id,anilist_id,name,rarity,strength,speed,abilities,iq,durability,evaluation_status,frozen,nsfw_source,pool_version FROM playable_characters WHERE evaluation_status='seed' AND COALESCE(nsfw_source,0)=0 AND frozen=1 AND COALESCE(pool_version,'')=${active}`);
    const stagedRows = await db.all(sql`SELECT id,anilist_id,name,rarity,strength,speed,abilities,iq,durability,evaluation_status,frozen,nsfw_source,pool_version FROM playable_characters WHERE evaluation_status='seed' AND COALESCE(nsfw_source,0)=0 AND frozen=1 AND COALESCE(pool_version,'') IN ('','current')`);
    const byId = new Map();
    for (const r of activeRows) byId.set(String(r.id), r);
    for (const r of stagedRows) byId.set(String(r.id), r);
    const eligible = [...byId.values()].filter(isPoolEligible);
    const raws = await db.all(sql`SELECT id, anilist_id, favourites, role_main, popularity_percentile FROM character_raw`);
    const v2 = await db.get(sql`SELECT COUNT(*) c FROM playable_characters WHERE COALESCE(pool_version,'')='promote-full-pool-tiebreak-v2'`);
    const testV2 = await db.get(sql`SELECT COUNT(*) c FROM playable_characters WHERE COALESCE(pool_version,'')='test-v2'`);
    if (input.repairTest) {
      await db.run(sql`UPDATE playable_characters SET pool_version=${active} WHERE COALESCE(pool_version,'')='test-v2'`);
    }
    return { ok:true, active, activeRows: activeRows.length, stagedRows: stagedRows.length, union: byId.size, eligible: eligible.length, raws: raws.length, v2Rows: Number(v2?.c ?? 0), testV2Rows: Number(testV2?.c ?? 0), repaired: !!input.repairTest };
  } catch (e) { return { ok:false, reason:'error', error:String(e?.message||e), stack:String(e?.stack||'').slice(0,500) }; }
}
