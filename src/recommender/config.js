// Every tunable number of the recommender, in one place. These are starting
// weights; scripts/eval-recommender.mjs measures changes to them.

const DAY = 24 * 60 * 60 * 1000;

export const DEFAULT_CONFIG = {
  // How strongly each kind of activity says "more like this".
  signals: {
    loved: 3,
    liked: 2,
    watched: 1.5,
    episodes: 1.5, // a series with at least episodesMin episodes marked
    episodesMin: 3,
    saved: 0.7,
    opened: 0.3, // opened and nothing else. Never negative.
    disliked: -2.5,
    implicitHalfLife: 60 * DAY,
    ratingHalfLife: 365 * DAY,
    // Manual marks from one day count for at most this many titles, so
    // bulk-marking old favorites cannot drown out everything else.
    sameDayManualCap: 5,
  },

  seeds: {
    fetch: 10, // strongest seeds to load
    dislikes: 3, // strongest dislikes to load
    max: 8, // seeds kept, chosen to cover different tastes
    diversity: 0.6, // how much an already covered taste is discounted
  },

  // Feature weights for comparing two titles. Common features are also
  // down-weighted by IDF, so "Drama" counts for less than a rare keyword.
  features: {
    keyword: 1.0,
    person: 0.9, // director or creator
    cast: 0.5,
    genre: 0.7,
    lang: 0.8,
    decade: 0.25,
  },

  candidates: {
    discoverMax: 4,
    detailMax: 30, // full details are fetched for the best of the pool only
    // List-level ranking that decides who gets details. Kept apart from
    // the final scoring weights so tuning those never changes the pool.
    prerank: { linkRec: 0.3, linkSimilar: 0.15, linkDiscover: 0.12, multiSeed: 0.06, quality: 0.15, langAffinity: 0.2 },
  },

  scoring: {
    best: 0.7, // share of the single best seed match
    average: 0.3, // share of the average over all seeds
    linkRec: 0.25, // TMDB lists it under "recommendations" for the seed
    linkSimilar: 0.12,
    linkDiscover: 0.15, // found by a Discover query built from the seeds
    dislike: 2, // how hard being closer to a disliked title than to any liked one counts
    multiSeed: 0.05, // per extra seed list it appears in
    multiSeedMax: 3,
    multiDiscoverShare: 1, // how much a Discover hit counts toward the above
    // Genre match (0..1) a Discover hit needs to count in full. Below it
    // the hit counts proportionally; with no shared genre, not at all.
    discoverGenreFit: 0.25,
    quality: 0.15,
    // Bayesian rating: pull titles with few votes toward the prior, so a
    // 9.5 with 12 votes does not win.
    bayesVotes: 300,
    bayesPrior: 6.5,
    // Bonus for titles in the languages the user actually watches, times
    // that language's share of the seed weight.
    langAffinity: 0.2,
  },

  rerank: {
    lambda: 0.75, // 1 = pure score, lower = more variety
    seedCoverage: 0.3, // head start for a seed with nothing in the list yet
    fewSeedsExploreShare: 0.34, // with 1 or 2 seeds: share of quality picks
    maxRunSameSeed: 3,
    maxPerFranchise: 2,
    exploreShare: 0.1,
    exploreMinRating: 7.2,
  },

  budget: { concurrency: 5, maxRequests: 45 },
  cache: { featureTtl: 7 * DAY, listTtl: DAY, resultTtl: 6 * 60 * 60 * 1000 },
  limit: 40,
};

// Shallow-merge overrides one level deep (enough for this flat config).
export const mergeConfig = (overrides = {}) => {
  const out = {};
  for (const k of Object.keys(DEFAULT_CONFIG)) {
    const base = DEFAULT_CONFIG[k];
    const over = overrides[k];
    if (base && typeof base === "object") {
      out[k] = { ...base, ...(over || {}) };
      for (const kk of Object.keys(base)) {
        if (base[kk] && typeof base[kk] === "object" && over && over[kk]) out[k][kk] = { ...base[kk], ...over[kk] };
      }
    } else {
      out[k] = over === undefined ? base : over;
    }
  }
  return out;
};
