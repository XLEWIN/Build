// tgcloud-first SQLite helpers. sdk `sql` + raw; NO explicit BEGIN/COMMIT; single-statement atomic; `INSERT OR IGNORE`; `rowsAffected`; `version`; bounded chunks; `tableExists`; safe; no fs; no secrets.
import { sql } from 'sdk/db';

export async function tableExists(db, name) { try { return !!(await db.get(sql`SELECT name FROM sqlite_master WHERE type='table' AND name=${name}`)); } catch { return false; } }
export async function safeCount(db, table, whereSql) { try { const w = whereSql ? ' WHERE ' + whereSql : ''; const r = await db.get(sql`SELECT COUNT(*) c FROM ${sql.raw(table)}${sql.raw(w)}`); return Number(r?.c ?? 0); } catch { return null; } }
export async function safeRun(db, fn) { try { return await fn(); } catch (e) { return { ok: false, reason: 'db_error', error: String(e?.message || e) }; } }
export async function* chunks(db, table, chunkSize = 200, baseWhere = 'COALESCE(nsfw_source,0)=0') {
  let offset = 0;
  while (true) { const rows = await db.all(sql`SELECT * FROM ${sql.raw(table)} WHERE ${sql.raw(baseWhere)} LIMIT ${chunkSize} OFFSET ${offset}`); if (!rows.length) return; yield rows; offset += rows.length; }
}
