// PHASE 5 â€” bounded, resumable, idempotent ingest. In-isolate: ONE page per invocation; no setTimeout, no loops over thousands.
import { sql } from 'sdk/db';
import { fetch as sdkFetch } from 'sdk';
import { anilistCall } from './anilist.js';
import { sanitizeDescription, nsfwFromMedia, isDefaultImage } from './safety.js';
import { identityKey, canonicalId, normName } from './normalize.js';

// Query proven working on live tgcloud (same shape as lib/import-all.js). No `genres` (not needed in-isolate; safety uses isAdult).
const PAGE_Q = `query($p:Int,$per:Int){Page(page:$p,perPage:$per){pageInfo{total hasNextPage lastPage}
  characters(sort:FAVOURITES_DESC){id name{full native} image{large} favourites gender age description(asHtml:false) siteUrl
  media(type:ANIME,sort:POPULARITY_DESC,perPage:1){edges{characterRole node{id idMal type isAdult title{romaji english native}
    averageScore popularity favourites format source seasonYear siteUrl coverImage{large extraLarge} bannerImage}}}}}}`;

async function getState(db, key) { try { const r = await db.get(sql`SELECT value FROM ingest_state WHERE key=${key}`); return r?.value ? JSON.parse(r.value) : null; } catch (e) { console.error('ingest_state read failed', String(e?.message || e)); return null; } }
async function setState(db, key, value) { try { await db.run(sql`INSERT OR REPLACE INTO ingest_state(key,value) VALUES (${key},${JSON.stringify(value)})`); } catch (e) { console.error('ingest_state write failed', String(e?.message || e)); } }

export async function ingestChunk(db, input = {}, deps = {}) {
  const source = input.source || 'anilist';
  const page = Math.max(1, +(input.page ?? 1)); const per = Math.min(50, Math.max(1, +(input.per ?? 25)));
  const cursor = input.cursor || `p${page}`;
  const now = deps.now || (() => Date.now());
  const doFetch = deps.doFetch || ((url, opts) => sdkFetch(url, opts));
  if (source !== 'anilist') return { ok: false, reason: 'unsupported_source' };

  const paceKey = 'anilist:pacing';
  const st = (await getState(db, paceKey)) || { next_allowed_at: 0, fails: 0 };
  const call = await anilistCall(doFetch, PAGE_Q, { p: page, per }, st, now);
  await setState(db, paceKey, st);
  // known AniList quirk: lastPage=N but page N+1 -> HTTP 400. Treat page>lastPage as graceful end-of-data, never fatal. Failed chunk leaves cursor.
  if (!call.ok && call.status === 400 && page > 1 && page > (st.lastPage ?? Number.MAX_SAFE_INTEGER)) {
    return { ok: true, page, per, cursor, upserted: 0, rejected: 0, hasNextPage: false, done: true, endOfData: true };
  }
  if (!call.ok) return { ok: false, reason: call.reason, status: call.status ?? null, wait_ms: call.wait_ms, permanent: !!call.permanent, errors: call.errors ?? null };

  const pageData = call.data?.Page || {};
  const info = pageData.pageInfo || {};
  const lastPage = Number.isInteger(info.lastPage) ? info.lastPage : (st.lastPage ?? null);
  const chars = pageData.characters || [];
  const hasNextPage = lastPage != null ? page < lastPage : !!info.hasNextPage;   // stop at pageInfo.lastPage; never overrun
  const result = await ingestBatch(db, chars, { cursor, hasNextPage, total: info.total ?? null, lastPage, lastPage: lastPage }, now);
  return { ok: true, page, per, cursor, lastPage, hasNextPage, done: !hasNextPage, ...result };
}

// Idempotent bounded batch (<=100 rows recommended; driver chunks accordingly). Shared with off-platform `scripts/ingest.mjs`.
export async function ingestBatch(db, chars = [], meta = {}, now = () => Date.now()) {
  let upserted = 0, rejected = 0; const rej = {};

  for (const c of chars) {
    const edges = c.media?.edges || [];
    const nsfw = nsfwFromMedia(edges);
    // Phase2: skip adult entirely; skip no real image; skip no ANIME media. nsfw columns kept as defense-in-depth.
    const animeEdges = edges.filter(e => !e?.node || String(e.node.type || 'ANIME').toUpperCase() === 'ANIME').slice(0, 1);   // media perPage=1
    const san = sanitizeDescription(c.description);
    const image = isDefaultImage(c.image?.large) ? null : ((c.image?.large ?? '').trim() || null);
    if (nsfw) { rejected++; rej.adult = (rej.adult || 0) + 1; continue; }
    if (!image) { rejected++; rej.no_image = (rej.no_image || 0) + 1; continue; }
    if (animeEdges.length === 0) { rejected++; rej.no_anime = (rej.no_anime || 0) + 1; continue; }
    const row = {
      anilist_id: c.id, mal_id: null, kitsu_id: null, name_norm: normName((c.name?.full ?? '').trim()), name_full: ((c.name?.full ?? '').trim()) || null,
      name_native: ((c.name?.native ?? '').trim()) || null, image_url: image, favourites: c.favourites ?? null,
      description: san.text, description_hash: String(san.text.length) + ':' + String(c.id),
      nsfw_source: nsfw, injection_suspected: san.injection_suspected,
      role_main: animeEdges.some(e => (e.characterRole || '').toUpperCase() === 'MAIN') ? 1 : 0,
      raw_json: JSON.stringify({ id: c.id, name: c.name, favourites: c.favourites, media: animeEdges.map(e => ({ role: e.characterRole, node: { id: e.node?.id, isAdult: e.node?.isAdult } })) }),
      source_api: 'anilist',
    };
    if (!row.anilist_id || !row.name_full) { rejected++; rej.no_identity = (rej.no_identity || 0) + 1; continue; }
    await db.run(sql`INSERT INTO character_raw(anilist_id,mal_id,kitsu_id,name_norm,name_full,name_native,image_url,favourites,description,description_hash,nsfw_source,injection_suspected,role_main,raw_json,source_api)
      VALUES (${row.anilist_id},${null},${null},${row.name_norm},${row.name_full},${row.name_native},${row.image_url},${row.favourites},${row.description},${row.description_hash},${row.nsfw_source},${row.injection_suspected},${row.role_main},${row.raw_json},${row.source_api})
      ON CONFLICT(anilist_id) DO UPDATE SET name_norm=excluded.name_norm, name_full=excluded.name_full, name_native=excluded.name_native,
      image_url=excluded.image_url, favourites=excluded.favourites, description=excluded.description, description_hash=excluded.description_hash,
      nsfw_source=excluded.nsfw_source, injection_suspected=excluded.injection_suspected, role_main=excluded.role_main, raw_json=excluded.raw_json`);
    const key = identityKey({ anilist_id: row.anilist_id });
    await db.run(sql`INSERT OR REPLACE INTO character_ids(character_id,provider,provider_id) VALUES (${canonicalId(row)},${'anilist'},${String(row.anilist_id)})`);

    for (const e of animeEdges) {
      const a = e.node; if (!a?.id) continue;
      await db.run(sql`INSERT INTO anime(anilist_id,mal_id,title_romaji,title_english,format,average_score,popularity,is_adult)
        VALUES (${a.id},${a.idMal ?? null},${a.title?.romaji ?? null},${a.title?.english ?? null},${a.format ?? null},${a.averageScore ?? null},${a.popularity ?? null},${a.isAdult ? 1 : 0})
        ON CONFLICT(anilist_id) DO UPDATE SET mal_id=excluded.mal_id, title_romaji=excluded.title_romaji, title_english=excluded.title_english,
        format=excluded.format, average_score=excluded.average_score, popularity=excluded.popularity, is_adult=MAX(anime.is_adult, excluded.is_adult)`);
      const rawRow = await db.get(sql`SELECT rowid AS rid FROM character_raw WHERE anilist_id=${row.anilist_id}`);   // character_anime.character_raw_id -> character_raw.id (rowid), NOT anilist_id
      const rawId = rawRow?.rid ?? rawRow?.id ?? rawRow?.rowid; if (rawId == null) continue;
      await db.run(sql`INSERT INTO character_anime(character_raw_id,anime_id,character_role)
        SELECT ${rawId}, ${a.id}, ${e.characterRole ?? null}
        WHERE NOT EXISTS (SELECT 1 FROM character_anime x WHERE x.character_raw_id=${rawId} AND x.anime_id=${a.id})`);
    }
    upserted++;
  }

  // cache only a compact summary; never truncated JSON; prune old entries
  await db.run(sql`INSERT INTO raw_source_cache(source,query_or_id,payload_json,fetched_at) VALUES (${'anilist'},${meta.cursor || 'batch'},${JSON.stringify({ cursor: meta.cursor || 'batch', count: chars.length, hasNextPage: !!meta.hasNextPage })},${now()})`);
  await db.run(sql`DELETE FROM raw_source_cache WHERE source=${'anilist'} AND id NOT IN (SELECT id FROM raw_source_cache WHERE source='anilist' ORDER BY fetched_at DESC LIMIT 200)`);

  // checkpoint AFTER writes are acknowledged
  await setState(db, `anilist:${meta.cursor || 'batch'}`, { source: 'anilist', cursor: meta.cursor || 'batch', upserted, rejected,
    rejected_reasons: rej, done: !meta.hasNextPage, total: meta.total ?? null, at: now() });
  return { upserted, rejected, rejected_reasons: rej, hasNextPage: !!meta.hasNextPage, done: !meta.hasNextPage };
}

// percent_rank window function (probe: available); ONE SQL statement, O(N log N), not O(N^2); bounded result.
export async function percentileChunk(db, opts = {}) {
  await db.run(sql`UPDATE character_raw SET popularity_percentile = (
    SELECT ROUND(100.0 * pr, 6) FROM (
      SELECT anilist_id, percent_rank() OVER (ORDER BY favourites) AS pr FROM character_raw WHERE COALESCE(nsfw_source,0)=0
    ) x WHERE x.anilist_id = character_raw.anilist_id)`);
  const c = await db.get(sql`SELECT COUNT(*) c FROM character_raw WHERE popularity_percentile IS NOT NULL`);
  return { ok: true, updated: Number(c?.c ?? 0) };
}



