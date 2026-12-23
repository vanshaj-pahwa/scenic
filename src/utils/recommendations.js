// One shared home for the recommendation engine's results. Home and the
// Watched tab both read from here (through useRecommendations), so they
// show the same list in the same order and the engine runs once for both.
//
// What is on screen never reshuffles: when the taste changes, titles that
// can no longer be recommended drop out at once and a fresh list is
// computed in the background, to be shown on the next visit.

import tmdbApi from "../api/tmdbApi";
import { recommend, createIdbCache } from "../recommender/index.js";
import { tasteHistory } from "./tasteHistory";
import { watchlist } from "./watchlist";
import { continueWatching } from "./continueWatching";
import { watchedEpisodes } from "./watchedEpisodes";

const keyOf = (mediaType, id) => `${mediaType}:${id}`;
const COLD_BUDGET = 45;
const SEED_BUDGET = 13;

let cache = null;
const getCache = () => {
  if (!cache) cache = createIdbCache();
  return cache;
};

let current = null; // the list on screen
let next = null; // a newer list, shown from the next visit on
let inFlight = null;
let rerun = false; // the taste changed while a run was in flight
let spotlight = null; // a title that was just finished
let wired = false;
let timer = null;
let generation = 0; // bumped by a reset, so an older run's answer is dropped
const listeners = new Set();
const seedRuns = new Map();

// Measured request counts, for the README and for debugging in the console.
export const recommendationStats = { runs: 0, requests: 0, last: null, seeds: [] };
if (typeof window !== "undefined") window.__scenicRecommendationStats = recommendationStats;

const inputs = () => ({
  taste: tasteHistory.getAll(),
  saved: watchlist.getAll(),
  episodes: watchedEpisodes.getAll(),
  continueList: continueWatching.getAll(),
  resetAt: tasteHistory.getResetAt(),
});

// Everything that must not be shown right now. Mirrors the engine's own
// exclusions, so a title leaves both rows the moment it is watched.
const excludedNow = () => {
  const out = new Set();
  for (const e of tasteHistory.getAll()) if (e.watchedAt || e.rating || e.hidden || e.seasons) out.add(keyOf(e.mediaType, e.id));
  for (const e of watchlist.getAll()) out.add(keyOf(e.mediaType, e.id));
  for (const e of continueWatching.getAll()) out.add(keyOf(e.mediaType, e.id));
  return out;
};

const watchedKeys = () => new Set(tasteHistory.getWatched().map((e) => keyOf(e.mediaType, e.id)));
let knownWatched = null;

const emit = () => listeners.forEach((fn) => fn());

const run = () => {
  if (inFlight) {
    rerun = true;
    return inFlight;
  }
  const mine = generation;
  inFlight = recommend({ api: tmdbApi, cache: getCache(), now: Date.now(), ...inputs() })
    .then((res) => {
      if (mine !== generation) return;
      recommendationStats.runs += 1;
      recommendationStats.requests += res.stats.requests;
      recommendationStats.last = { ...res.stats, status: res.status };
      if (res.status === "aborted") return;
      const showing = current && current.items && current.items.length > 0;
      if (!showing) {
        // Nothing on screen yet (first load, or the starter picker).
        current = res;
        next = null;
      } else {
        next = res;
        // One new pick from a title that was just finished goes first and
        // is outlined once. The other cards stay where they are.
        if (spotlight) {
          const have = new Set(current.items.map((it) => it.key));
          const pick = res.items.find((it) => it.mainSeed.key === spotlight && !have.has(it.key));
          if (pick) current = { ...current, items: [{ ...pick, fresh: true }, ...current.items.map((it) => ({ ...it, fresh: false }))] };
        }
      }
      spotlight = null;
    })
    .catch(() => {
      /* recommend never rejects; this guards the bookkeeping above */
    })
    .finally(() => {
      if (mine !== generation) return;
      inFlight = null;
      emit();
      if (rerun) {
        rerun = false;
        run();
      }
    });
  emit();
  return inFlight;
};

const onStoreChange = () => {
  // Notice a title that was just moved to Watched.
  const now = watchedKeys();
  if (knownWatched) for (const k of now) if (!knownWatched.has(k)) spotlight = k;
  knownWatched = now;
  seedRuns.clear();
  emit(); // excluded titles disappear immediately
  clearTimeout(timer);
  timer = setTimeout(run, 400); // then refresh in the background
};

const wire = () => {
  if (wired || typeof window === "undefined") return;
  wired = true;
  knownWatched = watchedKeys();
  tasteHistory.subscribe(onStoreChange);
  watchlist.subscribe(onStoreChange);
  continueWatching.subscribe(onStoreChange);
  watchedEpisodes.subscribe(onStoreChange);
};

// Called when a page that shows recommendations mounts: a visit.
export const ensureRecommendations = () => {
  wire();
  if (next) {
    current = next;
    next = null;
  }
  if (!current && !inFlight) run();
};

export const subscribeRecommendations = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

let lastSnapshot = null;
export const getRecommendations = () => {
  const excluded = excludedNow();
  const items = current ? current.items.filter((it) => !excluded.has(it.key)) : [];
  const status = current ? current.status : "loading";
  const snap = {
    status,
    loading: !current,
    refreshing: Boolean(inFlight) && Boolean(current),
    items,
    seeds: current ? current.seeds || [] : [],
  };
  // Keep the same object while nothing changed, so React can bail out.
  if (
    lastSnapshot &&
    lastSnapshot.status === snap.status &&
    lastSnapshot.loading === snap.loading &&
    lastSnapshot.refreshing === snap.refreshing &&
    lastSnapshot.items.length === items.length &&
    lastSnapshot.items.every((it, i) => it === items[i])
  ) {
    return lastSnapshot;
  }
  lastSnapshot = snap;
  return snap;
};

// "Not interested": hides this title only. It is not a dislike.
export const hideRecommendation = (item, hidden = true) => {
  tasteHistory.setHidden({ id: item.id, mediaType: item.mediaType, title: item.title, posterPath: item.posterPath }, hidden);
};

// Picks from one title ("Because you watched X"). Cached per title until
// the taste changes. budget caps the requests this may add.
export const seedRecommendations = (seedKey, { budget = SEED_BUDGET } = {}) => {
  wire();
  if (seedRuns.has(seedKey)) return seedRuns.get(seedKey);
  const promise = recommend({
    api: tmdbApi,
    cache: getCache(),
    now: Date.now(),
    ...inputs(),
    onlySeed: seedKey,
    config: { budget: { maxRequests: Math.max(0, Math.min(SEED_BUDGET, budget)) }, candidates: { detailMax: 12 }, limit: 30 },
  }).then((res) => {
    recommendationStats.requests += res.stats.requests;
    recommendationStats.seeds.push({ seed: seedKey, status: res.status, items: res.items.length, reason: res.reason || null, ...res.stats });
    return res;
  });
  seedRuns.set(seedKey, promise);
  return promise;
};

// Requests left of the cold-load budget after the main run.
export const remainingBudget = () =>
  Math.max(0, COLD_BUDGET - (recommendationStats.last ? recommendationStats.last.requests : COLD_BUDGET));

// "Reset recommendations": forget the taste (the watch history stays) and
// the cached picks.
export const resetRecommendations = async () => {
  tasteHistory.resetRecommendations();
  generation += 1;
  inFlight = null;
  rerun = false;
  clearTimeout(timer);
  current = null;
  next = null;
  seedRuns.clear();
  try {
    await getCache().delete("result");
    await getCache().delete("last-good");
  } catch (e) {
    /* the signature change invalidates the cached list anyway */
  }
  emit();
  run();
};

// For tests.
export const __resetRecommendationsForTests = () => {
  generation += 1;
  current = null;
  next = null;
  inFlight = null;
  rerun = false;
  spotlight = null;
  knownWatched = null;
  lastSnapshot = null;
  cache = null;
  seedRuns.clear();
  clearTimeout(timer);
  recommendationStats.runs = 0;
  recommendationStats.requests = 0;
  recommendationStats.last = null;
  recommendationStats.seeds = [];
};
