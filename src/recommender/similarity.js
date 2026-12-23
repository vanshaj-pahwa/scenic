// Compare two titles by the features they share.
//
// Each feature type (keywords, makers, cast, genres, language, decade) is
// compared on its own and the results are added up with the type weights
// from the config. Within a type, shared features count by how rare they
// are (IDF), so "Drama" says less than a rare keyword and a shared
// English says less than a shared Hindi.
//
// A title known only from a TMDB list has genres, language and decade but
// no keywords or people. At "full" level those missing types simply add
// nothing, so it can never look closer than a title with full details.

import { genreShare, langShare, langName } from "./genres.js";

const LOG100 = Math.log(100);
const rarity = (share) => Math.min(1, Math.log(1 / share) / LOG100);

const LIST_TYPES = ["genre", "lang", "decade"];
const FULL_TYPES = ["keyword", "person", "cast", "genre", "lang", "decade"];

const tokensOf = (item) => {
  const out = [];
  for (const g of item.genres || []) out.push({ token: `g:${g}`, type: "genre", label: g.toLowerCase() });
  if (item.lang) out.push({ token: `l:${item.lang}`, type: "lang", label: `in ${langName(item.lang)}` });
  if (item.decade) out.push({ token: `d:${item.decade}`, type: "decade", label: `${item.decade}s` });
  if (item.detailed) {
    for (const k of item.keywords || []) out.push({ token: `k:${k.id}`, type: "keyword", label: k.name });
    for (const p of item.people || []) {
      out.push({ token: `p:${p.id}`, type: "person", label: `${item.mediaType === "tv" ? "creator" : "director"} ${p.name}` });
    }
    for (const c of item.cast || []) out.push({ token: `c:${c.id}`, type: "cast", label: `with ${c.name}` });
  }
  return out;
};

// Document frequencies for the open-ended features, over the titles we
// hold full details for. Genres and languages use fixed shares instead,
// because this small corpus is already skewed toward the user's taste.
export const buildIdf = (docs) => {
  const df = new Map();
  let n = 0;
  for (const d of docs) {
    if (!d || !d.detailed) continue;
    n += 1;
    const seen = new Set();
    for (const t of tokensOf(d)) {
      if (seen.has(t.token)) continue;
      seen.add(t.token);
      if (t.type === "keyword" || t.type === "person" || t.type === "cast") df.set(t.token, (df.get(t.token) || 0) + 1);
    }
  }
  return { df, n };
};

const idfOf = (t, idf) => {
  if (t.type === "genre") return rarity(genreShare(t.token.slice(2)));
  if (t.type === "lang") return rarity(langShare(t.token.slice(2)));
  if (t.type === "decade") return 0.5;
  const n = Math.max(1, idf.n);
  const df = Math.max(1, idf.df.get(t.token) || 1);
  return Math.log(1 + n / df) / Math.log(1 + n);
};

// { types: { genre: { map: token -> { idf, label }, norm }, ... } }
export const vectorOf = (item, idf) => {
  const types = {};
  for (const t of tokensOf(item)) {
    const bucket = types[t.type] || (types[t.type] = { map: new Map(), sq: 0 });
    if (bucket.map.has(t.token)) continue;
    const w = idfOf(t, idf);
    bucket.map.set(t.token, { idf: w, label: t.label });
    bucket.sq += w * w;
  }
  for (const k of Object.keys(types)) types[k].norm = Math.sqrt(types[k].sq);
  return { types };
};

export const EMPTY_VECTOR = { types: {} };

// weights: config.features. level "list" compares on list data only (used
// to pre-rank before details are fetched); "full" uses everything.
// Returns the similarity (0..1) and the shared features behind it, largest
// contribution first. The contributions add up to the similarity.
export const makeSimilarity = (weights, level = "full") => {
  const typeNames = level === "list" ? LIST_TYPES : FULL_TYPES;
  const total = typeNames.reduce((s, t) => s + (weights[t] || 0), 0) || 1;
  return (a, b) => {
    const shared = [];
    const byType = {};
    let sim = 0;
    if (!a || !b) return { sim, shared, byType };
    for (const type of typeNames) {
      const x = a.types[type];
      const y = b.types[type];
      const w = weights[type] || 0;
      if (!x || !y || !w || !x.norm || !y.norm) continue;
      const [small, large] = x.map.size <= y.map.size ? [x, y] : [y, x];
      const hits = [];
      let idfSum = 0;
      for (const [token, p] of small.map) {
        const q = large.map.get(token);
        if (!q) continue;
        hits.push({ token, label: p.label, dot: p.idf * q.idf });
        idfSum += p.idf;
      }
      if (hits.length === 0) continue;
      // Cosine within the type, scaled by how rare the shared features are.
      const scale = (w * (idfSum / hits.length)) / (x.norm * y.norm * total);
      // 0..1 for this type alone, before the type weight.
      byType[type] = (hits.reduce((s, h) => s + h.dot, 0) * (idfSum / hits.length)) / (x.norm * y.norm);
      for (const h of hits) {
        const part = h.dot * scale;
        sim += part;
        shared.push({ token: h.token, type, label: h.label, part });
      }
    }
    shared.sort((p, q) => q.part - p.part || (p.token < q.token ? -1 : 1));
    return { sim, shared, byType };
  };
};
