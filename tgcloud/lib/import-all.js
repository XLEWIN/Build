// BuildAnimeBot — tgcloud RAW bulk import (reachable) using ONLY sdk.fetch + db. No npm.
// Runs ON Telegram Serverless: `npx tgcloud run lib/import-all '{ "pages": 4, "startPage": 1 }'`
// Chunked + resumable (per invocation CPU/time limits + 30MB fetch cap + SQLite var limit -> chunk inserts).
// RAW staging only -> character_raw + anime + character_anime + raw_source_cache. NOT scored `characters`.
// Scoring/rarity/quota/review/freeze = separate stage (MASTER_PROMPT v1.0; needs LLM key + full-pool + review).
// AniList primary (no key; ~5000 paging cap, FAVOURITES_DESC; 30 req/min design + backoff + Retry-After).
import { db, fetch } from 'sdk';
import { sql } from 'sdk/db';
import { anime, character_raw, character_anime, raw_source_cache } from '../schema.js';
import { norm } from './rarity.js';
import { anilistCall } from './ingest/anilist.js';
import { isDefaultImage, nsfwFromMedia } from './ingest/safety.js';

const ANILIST = 'https://graphql.anilist.co';
const PER = 50;
// NOTE: tgcloud V8 isolate has NO setTimeout/timers; rely on sequential awaits + AniList 429 retry-after; chunk pages small.

// one hardened path: Retry-After on 429; bounded backoff; no blind `continue`. 
const _st = { next_allowed_at: 0, fails: 0, lastPage: null };
async function anilist(query, variables) {
  const r = await anilistCall((url, opts) => fetch(url, opts), query, variables, _st, Date.now);
  if (!r.ok) { console.error('import-all anilist failed', r.reason, r.status ?? '', r.wait_ms ?? ''); return null; }
  return { data: r.data, __end: r.status === 400 };   // caller treats 400 page>lastPage graceful
}

const MEDIA_Q = `query($p:Int,$per:Int){Page(page:$p,perPage:$per){pageInfo{total hasNextPage lastPage}
  media(type:ANIME,sort:POPULARITY_DESC){id idMal title{romaji english native} format type averageScore
  popularity favourites isAdult seasonYear source siteUrl coverImage{large extraLarge} bannerImage}}}`;
const CHAR_Q = `query($p:Int,$per:Int){Page(page:$p,perPage:$per){pageInfo{total hasNextPage lastPage}
  characters(sort:FAVOURITES_DESC){id name{full native alternative} image{large} favourites gender age description(asHtml:false) siteUrl
  media(type:ANIME,sort:POPULARITY_DESC,perPage:1){edges{characterRole node{id idMal type isAdult title{romaji english native}
    averageScore popularity favourites format source seasonYear siteUrl coverImage{large extraLarge} bannerImage}}}}}}`;

async function upsertAnime(n, adultHint = false) {
  if (!n?.id) return null;
  await db.insert(anime).values({
    anilist_id: n.id, mal_id: n.idMal ?? null,
    title_romaji: n.title?.romaji ?? null, title_english: n.title?.english ?? null, title_native: n.title?.native ?? null,
    format: n.format ?? null, type: n.type ?? null, average_score: n.averageScore ?? null, popularity: n.popularity ?? null,
    favourites: n.favourites ?? null, is_adult: (n.isAdult || adultHint) ? 1 : 0, season_year: n.seasonYear ?? null,
    source: n.source ?? null, site_url: n.siteUrl ?? null, cover_image: n.coverImage?.large ?? n.coverImage?.extraLarge ?? null,
    banner_image: n.bannerImage ?? null, source_api: 'anilist',
  }).onConflictDoUpdate({ target: anime.anilist_id, set: { popularity: n.popularity ?? null, average_score: n.averageScore ?? null, favourites: n.favourites ?? null } }).run();
  const row = await db.select({ id: anime.id }).from(anime).where(sql`${anime.anilist_id} = ${n.id}`).get();
  return row?.id ?? null;
}

export default async function importAll(input = {}) {
  const mode = input.mode || 'characters';      // 'characters' | 'anime'
  const startPage = +(input.startPage ?? 1);
  const pages = +(input.pages ?? 1);
  const per = +(input.per ?? PER);
  let upserted = 0, skippedNsfw = 0;

  if (mode === 'anime') {
    for (let p = startPage; p < startPage + pages; p++) {
      const j = await anilist(MEDIA_Q, { p, per });
      const page = j?.data?.Page; if (!page) break;
      for (const m of page.media || []) { if (m.isAdult) { skippedNsfw++; continue; } await upsertAnime(m); upserted++; }
      await db.insert(raw_source_cache).values({ source: 'anilist', query_or_id: 'anime-page-' + p, payload_json: JSON.stringify(page).slice(0, 90000), fetched_at: new Date() }).run();
      if (!page.pageInfo?.hasNextPage) break;
      // no timer; chunked + sequential instead
    }
    return { mode, startPage, pages, upserted, skippedNsfw };
  }

  let lastPage = null;
  for (let p = startPage; p < startPage + pages; p++) {
    if (lastPage != null && p > lastPage) break;                                 // known AniList page-N+1-400 quirk; never fatal
    const j = await anilist(CHAR_Q, { p, per });
    const page = j?.data?.Page; if (!page) break;                                 // incl. graceful 400 page>lastPage
    if (Number.isInteger(page.pageInfo?.lastPage)) lastPage = page.pageInfo.lastPage;
    for (const c of page.characters || []) {
      const edges = c.media?.edges ?? [];
      const adult = nsfwFromMedia(edges); if (adult) { skippedNsfw++; continue; } // skip adult entirely
      const animeEdges = edges.filter(e => !e?.node || String(e.node.type || 'ANIME').toUpperCase() === 'ANIME').slice(0, 1);
      if (animeEdges.length === 0) continue;                                      // skip no ANIME media
      const image = isDefaultImage(c.image?.large) ? null : ((c.image?.large ?? '').trim() || null);
      if (!image) continue;                                                       // skip no real image / placeholder
      const roleMain = animeEdges.some(e => (e?.characterRole || '').toUpperCase() === 'MAIN') ? 1 : 0;
      const nameFull = ((c.name?.full ?? '').trim()) || null; if (!nameFull) continue;
      await db.insert(character_raw).values({
        anilist_id: c.id, mal_id: null, name_norm: norm(nameFull), name_full: nameFull, name_native: ((c.name?.native ?? '').trim()) || null,
        image_url: image, favourites: c.favourites ?? null, gender: c.gender ?? null, age: c.age ?? null,
        description: (c.description ?? '').slice(0, 4000), nsfw_source: 0, role_main: roleMain,
        raw_json: JSON.stringify(c).slice(0, 8000), source_api: 'anilist',
      }).onConflictDoUpdate({ target: character_raw.anilist_id, set: { favourites: c.favourites ?? null } }).run();
      const raw = await db.select({ id: character_raw.id }).from(character_raw).where(sql`${character_raw.anilist_id} = ${c.id}`).get();
      const rawId = raw?.id ?? null;
      for (const e of animeEdges) {
        const aid = await upsertAnime(e?.node, false);
        if (aid && rawId) {   // idempotent + unique-guarded; no duplicate links on re-run
          await db.run(sql`INSERT INTO character_anime(character_raw_id, anime_id, character_role) SELECT ${rawId}, ${aid}, ${e?.characterRole ?? null} WHERE NOT EXISTS (SELECT 1 FROM character_anime x WHERE x.character_raw_id=${rawId} AND x.anime_id=${aid})`);
        }
      }
      upserted++;
    }
    await db.insert(raw_source_cache).values({ source: 'anilist', query_or_id: 'char-page-' + p, payload_json: JSON.stringify(page).slice(0, 90000), fetched_at: new Date() }).run();
    const hasNextPage = lastPage != null ? p < lastPage : !!page.pageInfo?.hasNextPage;
    if (!hasNextPage) break;
  }
  return { mode, startPage, pages, upserted, skippedNsfw, note: 'raw only; run percentile + scoring stage separately; AniList ~5000 cap; lastPage + 400 guard' };
}

// run AFTER raw import to recompute popularity percentile across FULL pool: `npx tgcloud run lib/percentile`
export async function percentile() {
  const rows = await db.select({ id: character_raw.id, favourites: character_raw.favourites }).from(character_raw).where(sql`${character_raw.nsfw_source} = 0`).all();
  const vals = rows.map(r => r.favourites).filter(v => typeof v === 'number'); const n = vals.length;
  for (const r of rows) {
    let pct = 50;
    if (typeof r.favourites === 'number' && n > 1) { const less = vals.filter(x => x < r.favourites).length, eq = vals.filter(x => x === r.favourites).length; pct = +(((less + (eq - 1) / 2) / (n - 1)) * 100).toFixed(2); }
    await db.update(character_raw).set({ popularity_percentile: pct }).where(sql`${character_raw.id} = ${r.id}`).run();
  }
  return { recomputed: rows.length };
}

