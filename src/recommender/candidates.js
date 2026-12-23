// Build the candidate pool: which seeds to use, which Discover queries to
// run, what to exclude, and which candidates deserve a full detail fetch.

import { genreId, genreShare } from "./genres.js";

// Keep the strongest seeds that cover different tastes, not eight
// versions of the same one. Greedy: each pick is discounted by how close
// it is to the seeds already chosen.
export const selectSeeds = (seeds, vec, sim, { max, diversity }) => {
  const left = [...seeds];
  const chosen = [];
  while (left.length && chosen.length < max) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    left.forEach((s, i) => {
      let overlap = 0;
      for (const c of chosen) overlap = Math.max(overlap, sim(vec(s.key), vec(c.key)).sim);
      const val = s.weight * (1 - diversity * Math.min(1, overlap * 2));
      if (val > bestVal) {
        bestVal = val;
        bestIdx = i;
      }
    });
    chosen.push(left.splice(bestIdx, 1)[0]);
  }
  return chosen;
};

const today = (now) => new Date(now).toISOString().slice(0, 10);

// At most `discoverMax` Discover queries from the seeds' top languages,
// keywords and genres. Sorted by rating with a vote floor, never by
// popularity, so popular titles cannot take over. For non-English seeds a
// same-language query comes first, because TMDB's own recommendations are
// weak there. fewSeeds (1 or 2 seeds) asks for well-rated titles in the
// seeds' languages, English included.
export const buildDiscoverQueries = (seeds, featureOf, { discoverMax }, { fewSeeds = false, now }) => {
  const feats = seeds.map((s) => ({ seed: s, f: featureOf(s.key) })).filter((x) => x.f);
  if (feats.length === 0) return [];
  const common = { include_adult: false, sort_by: "vote_average.desc" };
  const dateKey = (type) => (type === "tv" ? "first_air_date.lte" : "primary_release_date.lte");
  const make = (mediaType, params, seedKeys, kind) => ({
    mediaType,
    params: { ...common, [dateKey(mediaType)]: today(now), ...params },
    seedKeys,
    kind,
  });

  // Languages, by total seed weight.
  const langs = new Map();
  for (const { seed, f } of feats) {
    if (!f.lang || (f.lang === "en" && !fewSeeds)) continue;
    const l = langs.get(f.lang) || { lang: f.lang, weight: 0, members: [] };
    l.weight += seed.weight;
    l.members.push({ seed, f });
    langs.set(f.lang, l);
  }
  const langQueries = [...langs.values()]
    .sort((a, b) => b.weight - a.weight || (a.lang < b.lang ? -1 : 1))
    .map((l) => {
      const top = l.members.reduce((a, b) => (b.seed.weight > a.seed.weight ? b : a));
      const mediaType = top.f.mediaType;
      // The rarest genre of the strongest seed that this media type has.
      const genre = [...(top.f.genres || [])]
        .filter((g) => genreId(mediaType, g) != null)
        .sort((a, b) => genreShare(a) - genreShare(b))[0];
      const params = { with_original_language: l.lang, "vote_count.gte": l.lang === "en" ? 500 : 40 };
      if (genre && !fewSeeds) params.with_genres = genreId(mediaType, genre);
      return make(mediaType, params, l.members.map((m) => m.seed.key), "lang");
    });

  // Keywords: prefer ones several seeds share.
  const kws = new Map();
  for (const { seed, f } of feats) {
    for (const k of f.keywords || []) {
      const e = kws.get(k.id) || { id: k.id, weight: 0, members: [], types: { movie: 0, tv: 0 } };
      e.weight += seed.weight;
      e.members.push(seed.key);
      e.types[f.mediaType] += seed.weight;
      kws.set(k.id, e);
    }
  }
  const kwQueries = [...kws.values()]
    .filter((k) => k.members.length >= 2)
    .sort((a, b) => b.members.length - a.members.length || b.weight - a.weight || a.id - b.id)
    .map((k) =>
      make(k.types.tv > k.types.movie ? "tv" : "movie", { with_keywords: k.id, "vote_count.gte": 80 }, k.members, "keyword")
    );

  // Genre pair of the strongest seed.
  const genreQueries = [];
  const seenTypes = new Set();
  for (const { seed, f } of feats) {
    if (seenTypes.has(f.mediaType)) continue;
    const ids = [...(f.genres || [])]
      .sort((a, b) => genreShare(a) - genreShare(b))
      .map((g) => genreId(f.mediaType, g))
      .filter((id) => id != null);
    const pair = [...new Set(ids)].slice(0, 2);
    if (pair.length === 0) continue;
    seenTypes.add(f.mediaType);
    const params = { with_genres: pair.join(","), "vote_count.gte": 300 };
    if (f.lang) params.with_original_language = f.lang;
    genreQueries.push(make(f.mediaType, params, [seed.key], "genre"));
  }

  // Interleave so no single kind uses up the budget.
  const order = [langQueries, kwQueries, genreQueries];
  const out = [];
  const seen = new Set();
  for (let round = 0; out.length < discoverMax && round < discoverMax; round++) {
    for (const list of order) {
      const q = list[round];
      if (!q || out.length >= discoverMax) continue;
      const id = queryKey(q);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(q);
    }
  }
  return out;
};

export const queryKey = (q) =>
  `discover:${q.mediaType}:${Object.keys(q.params).sort().map((k) => `${k}=${q.params[k]}`).join("&")}`;

// Why a list item cannot be recommended, or null when it can.
export const rejectReason = (item, exclude, now) => {
  if (!item) return "missing";
  if (exclude.has(item.key)) return "excluded";
  if (item.adult) return "adult";
  if (!item.posterPath) return "no poster";
  if (!item.date || item.date > today(now)) return "unreleased";
  return null;
};

// Merge the seeds' recommendation and similar lists with the Discover
// results. Duplicates collapse by mediaType:id and remember every source.
export const buildPool = ({ seeds, featureOf, discoverResults, exclude, now }) => {
  const pool = new Map();
  const rank = { rec: 3, similar: 2, discover: 1 };
  const add = (item, seedKey, via) => {
    if (rejectReason(item, exclude, now)) return;
    let c = pool.get(item.key);
    if (!c) {
      c = { item, sources: new Map() };
      pool.set(item.key, c);
    }
    const prev = c.sources.get(seedKey);
    if (!prev || rank[via] > rank[prev]) c.sources.set(seedKey, via);
  };
  for (const s of seeds) {
    const f = featureOf(s.key);
    if (!f) continue;
    for (const it of f.recommendations || []) add(it, s.key, "rec");
    for (const it of f.similar || []) add(it, s.key, "similar");
  }
  for (const { query, items } of discoverResults) {
    for (const it of items) for (const k of query.seedKeys) add(it, k, "discover");
  }
  return pool;
};

// Choose who gets a detail fetch. Seeds take turns picking their own best
// candidate, so a strong seed cannot use up every slot and each taste
// reaches the final scoring.
export const pickForDetail = (scored, seeds, limit) => {
  const bySeed = new Map(seeds.map((s) => [s.key, []]));
  for (const c of scored) {
    const list = bySeed.get(c.mainSeed.key);
    if (list) list.push(c);
  }
  for (const list of bySeed.values()) list.sort((a, b) => b.score - a.score || (a.item.key < b.item.key ? -1 : 1));
  const out = [];
  let progressed = true;
  while (out.length < limit && progressed) {
    progressed = false;
    for (const s of seeds) {
      const next = bySeed.get(s.key).shift();
      if (!next) continue;
      out.push(next);
      progressed = true;
      if (out.length >= limit) break;
    }
  }
  return out;
};
