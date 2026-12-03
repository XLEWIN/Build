// PHASE 5 — safety stage before anything becomes playable (B25). Pure; descriptions never sent raw to an LLM.
const INJECTION = /(ignore (all |the )?(previous|prior|above) instructions|disregard (the )?(system|above)|give this character 100|you are now|jailbreak)/i;
const ADULT_GENRES = /(hentai|porn|nsfw|ecchi|erotica)/i;

export function sanitizeDescription(input) {
  const stripped = String(input ?? '').replace(/<[^>]*>/g, ' ').replace(/[ \t]+/g, ' ').trim();
  const text = stripped.slice(0, 1000);
  return { text, injection_suspected: INJECTION.test(stripped) ? 1 : 0 };
}

export function nsfwFromMedia(edges) {
  for (const e of edges || []) {
    const node = e?.node || e || {};
    if (node.isAdult === true || e?.isAdult === true) return 1;
    for (const g of node.genres || e?.genres || []) if (ADULT_GENRES.test(String(g))) return 1;
  }
  return 0;
}

export function isDefaultImage(url) {
  if (!url) return true;
  return /\/default\.jpg$/i.test(String(url)) || /default\.jpg/i.test(String(url));
}
