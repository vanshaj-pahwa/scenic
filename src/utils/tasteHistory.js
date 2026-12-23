// Taste history: the single record of what the user opened, watched, rated
// or hid. Feeds the Watched tab and the recommendation engine. Persisted to
// localStorage and synced across components and tabs via a change event,
// like the other stores. Titles are keyed by mediaType:id because a movie
// and a series can share an id.

import { continueWatching } from "./continueWatching";
import { watchlist } from "./watchlist";
import { watchedEpisodes } from "./watchedEpisodes";

const KEY = "scenic:taste";
const EVENT = "scenic:taste-changed";
const VERSION = 1;
export const MAX_TITLES = 2000;
const UNDO_TTL = 24 * 60 * 60 * 1000;

export const RATINGS = ["loved", "liked", "disliked"];
const ASK_KINDS = ["finish", "rate", "declined"];

// Used when storage is blocked or full, so the current visit still works.
let memory = null;
// Last parsed state, reused while the stored string is unchanged. Many
// cards read this store on every change, so parsing once matters.
let cacheRaw = null;
let cacheState = null;

const emptyState = () => ({
  v: VERSION,
  imported: false,
  // Set by "Reset recommendations". Titles watched before it stay in the
  // history but no longer count as taste signals.
  resetAt: 0,
  settings: { askFinish: true },
  titles: {},
});

export const tasteKey = (mediaType, id) => `${mediaType}:${id}`;

const isMediaType = (t) => t === "movie" || t === "tv";
const num = (v) => (Number.isFinite(v) ? v : null);
const normId = (id) => {
  const n = Number(id);
  return Number.isFinite(n) && String(id).trim() !== "" ? n : null;
};

const blankEntry = (mediaType, id, now) => ({
  id,
  mediaType,
  title: "",
  posterPath: null,
  rating: null,
  ratedAt: null,
  hidden: false,
  openCount: 0,
  lastOpenedAt: null,
  watchedAt: null,
  watchedSource: null,
  airedAtWatch: null,
  addedAt: now,
});

// Rebuild an entry from untrusted storage, keeping only known fields.
const sanitizeEntry = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const id = normId(raw.id);
  if (id == null || !isMediaType(raw.mediaType)) return null;
  const e = blankEntry(raw.mediaType, id, num(raw.addedAt) || 0);
  e.title = typeof raw.title === "string" ? raw.title : "";
  e.posterPath = typeof raw.posterPath === "string" ? raw.posterPath : null;
  e.rating = RATINGS.includes(raw.rating) ? raw.rating : null;
  e.ratedAt = e.rating ? num(raw.ratedAt) : null;
  e.hidden = raw.hidden === true;
  e.openCount = Math.max(0, Math.floor(num(raw.openCount) || 0));
  e.lastOpenedAt = num(raw.lastOpenedAt);
  e.watchedAt = num(raw.watchedAt);
  e.watchedSource = e.watchedAt
    ? raw.watchedSource === "manual" ? "manual" : "auto"
    : null;
  e.airedAtWatch = e.watchedAt ? num(raw.airedAtWatch) : null;
  if (ASK_KINDS.includes(raw.ask)) {
    e.ask = raw.ask;
    e.askAt = num(raw.askAt) || 0;
    if (raw.askCtx && typeof raw.askCtx === "object") e.askCtx = raw.askCtx;
  }
  if (raw.needsMeta === true) {
    e.needsMeta = true;
    e.metaFails = Math.max(0, Math.floor(num(raw.metaFails) || 0));
  }
  // Seasons the user finished of a series they have not finished as a
  // whole: { [season]: { at, count } }.
  if (raw.seasons && typeof raw.seasons === "object" && !Array.isArray(raw.seasons)) {
    const seasons = {};
    for (const n of Object.keys(raw.seasons)) {
      const s = raw.seasons[n];
      if (Number(n) >= 1 && s && num(s.at)) seasons[Number(n)] = { at: s.at, count: num(s.count) || 0 };
    }
    if (Object.keys(seasons).length) e.seasons = seasons;
  }
  if (raw.newEpisodes === true) e.newEpisodes = true;
  if (num(raw.airedCheckedAt)) e.airedCheckedAt = raw.airedCheckedAt;
  if (raw.undo && typeof raw.undo === "object" && num(raw.undo.at)) e.undo = raw.undo;
  return e;
};

const sanitizeState = (raw) => {
  const state = emptyState();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return state;
  state.imported = raw.imported === true;
  state.resetAt = num(raw.resetAt) || 0;
  if (raw.settings && typeof raw.settings === "object") {
    state.settings.askFinish = raw.settings.askFinish !== false;
  }
  const titles = raw.titles && typeof raw.titles === "object" ? raw.titles : {};
  for (const k of Object.keys(titles)) {
    const e = sanitizeEntry(titles[k]);
    if (e) state.titles[tasteKey(e.mediaType, e.id)] = e;
  }
  return state;
};

const load = () => {
  if (typeof window === "undefined") return memory || emptyState();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw == null) return memory || emptyState();
    if (raw === cacheRaw && cacheState) return cacheState;
    const state = sanitizeState(JSON.parse(raw));
    cacheRaw = raw;
    cacheState = state;
    return state;
  } catch {
    // Blocked storage or corrupt JSON: start clean without throwing.
    return memory || emptyState();
  }
};

// A title is protected from eviction once it carries a real signal.
const isProtected = (e) =>
  Boolean(e.watchedAt || e.rating || e.hidden || e.seasons || e.ask === "finish" || e.ask === "rate");

const enforceCap = (state) => {
  const keys = Object.keys(state.titles);
  if (keys.length <= MAX_TITLES) return;
  const droppable = keys
    .filter((k) => !isProtected(state.titles[k]))
    .sort((a, b) => {
      const ea = state.titles[a];
      const eb = state.titles[b];
      return (ea.lastOpenedAt || ea.addedAt || 0) - (eb.lastOpenedAt || eb.addedAt || 0);
    });
  let over = keys.length - MAX_TITLES;
  for (const k of droppable) {
    if (over <= 0) break;
    delete state.titles[k];
    over -= 1;
  }
};

const save = (state) => {
  enforceCap(state);
  const now = Date.now();
  for (const k of Object.keys(state.titles)) {
    const u = state.titles[k].undo;
    if (u && now - u.at > UNDO_TTL) delete state.titles[k].undo;
  }
  try {
    const raw = JSON.stringify(state);
    localStorage.setItem(KEY, raw);
    memory = null;
    cacheRaw = raw;
    cacheState = state;
  } catch {
    // Quota or disabled storage: keep working from memory for this visit.
    memory = state;
  }
  try {
    window.dispatchEvent(new CustomEvent(EVENT));
  } catch {
    /* ignore */
  }
};

// One-time import of what the older stores already know. Reads only.
const importExisting = (state) => {
  const now = Date.now();
  const ensure = (mediaType, rawId) => {
    const id = normId(rawId);
    if (id == null || !isMediaType(mediaType)) return null;
    const k = tasteKey(mediaType, id);
    if (!state.titles[k]) state.titles[k] = blankEntry(mediaType, id, now);
    return state.titles[k];
  };
  const fill = (e, it) => {
    if (!e.title && typeof it.title === "string") e.title = it.title;
    if (!e.posterPath && typeof it.posterPath === "string") e.posterPath = it.posterPath;
  };
  try {
    for (const it of [].concat(continueWatching.getAll() || [])) {
      const e = it && ensure(it.mediaType, it.id);
      if (!e) continue;
      fill(e, it);
      e.openCount = Math.max(e.openCount, 1);
      e.lastOpenedAt = Math.max(e.lastOpenedAt || 0, num(it.openedAt) || now);
    }
    for (const it of [].concat(watchlist.getAll() || [])) {
      const e = it && ensure(it.mediaType, it.id);
      if (e) fill(e, it);
    }
    // watchedEpisodes only stores ids, so titles and posters are fetched
    // later by the migration (needsMeta). Nothing is marked watched here.
    const series = watchedEpisodes.getAll() || {};
    for (const sid of Object.keys(series)) {
      const eps = (series[sid] && series[sid].episodes) || {};
      if (Object.keys(eps).length === 0) continue;
      const e = ensure("tv", sid);
      if (!e) continue;
      e.openCount = Math.max(e.openCount, 1);
      const last = series[sid].lastWatched && num(series[sid].lastWatched.at);
      e.lastOpenedAt = Math.max(e.lastOpenedAt || 0, last || 0) || now;
      if (!e.title) {
        e.needsMeta = true;
        e.metaFails = 0;
      }
    }
  } catch {
    /* a broken older store must not block the taste store */
  }
  state.imported = true;
};

const read = () => {
  const state = load();
  if (!state.imported) {
    importExisting(state);
    save(state);
  }
  return state;
};

// Read, change, write. fn returns false to skip the write.
const mutate = (fn) => {
  const state = read();
  const result = fn(state);
  if (result !== false) save(state);
  else {
    // Nothing is written, so drop the parsed copy in case fn touched it.
    cacheRaw = null;
    cacheState = null;
  }
  return state;
};

const upsert = (state, entry, now) => {
  const id = normId(entry && entry.id);
  if (id == null || !isMediaType(entry.mediaType)) return null;
  const k = tasteKey(entry.mediaType, id);
  const e = state.titles[k] || blankEntry(entry.mediaType, id, now);
  if (entry.title) e.title = entry.title;
  if (entry.posterPath) e.posterPath = entry.posterPath;
  if (e.title && e.needsMeta) {
    delete e.needsMeta;
    delete e.metaFails;
  }
  state.titles[k] = e;
  return e;
};

const find = (state, mediaType, id) => state.titles[tasteKey(mediaType, normId(id))] || null;

// Readers get copies, so later writes never change an object they hold.
const copy = (e) => (e ? { ...e } : null);

// Drop an entry that no longer carries any signal.
const pruneIfEmpty = (state, e) => {
  if (!isProtected(e) && e.openCount === 0 && !e.ask) {
    delete state.titles[tasteKey(e.mediaType, e.id)];
  }
};

export const tasteHistory = {
  getAll: () => Object.values(read().titles).map(copy),

  get: (mediaType, id) => copy(find(read(), mediaType, id)),

  // The user started playing a title.
  recordOpen: (entry) => {
    const now = Date.now();
    mutate((state) => {
      const e = upsert(state, entry, now);
      if (!e) return false;
      e.openCount += 1;
      e.lastOpenedAt = now;
      // "Not yet" only holds until the title is opened again.
      if (e.ask === "declined") {
        delete e.ask;
        delete e.askAt;
        delete e.askCtx;
      }
      return true;
    });
  },

  markWatched: (entry, { source = "manual", airedCount = null, at = Date.now(), undo = null } = {}) => {
    mutate((state) => {
      const e = upsert(state, entry, at);
      if (!e) return false;
      e.watchedAt = at;
      e.watchedSource = source === "manual" ? "manual" : "auto";
      e.airedAtWatch = e.mediaType === "tv" ? num(airedCount) : null;
      delete e.newEpisodes;
      if (e.ask === "finish" || e.ask === "declined") {
        delete e.ask;
        delete e.askAt;
        delete e.askCtx;
      }
      if (undo) e.undo = undo;
      return true;
    });
  },

  // Removing a title from Watched clears its rating too. Options:
  // prev restores an earlier watched state (Undo on a re-watch), rating and
  // ratedAt put back the rating from before the mark (Undo), and keepRating
  // leaves the rating alone (a series that is merely no longer complete).
  unmarkWatched: (mediaType, id, { prev = null, rating, ratedAt = null, keepRating = false } = {}) => {
    mutate((state) => {
      const e = find(state, mediaType, id);
      if (!e || !e.watchedAt) return false;
      e.watchedAt = prev ? num(prev.watchedAt) : null;
      e.watchedSource = e.watchedAt ? prev.watchedSource || "auto" : null;
      e.airedAtWatch = e.watchedAt ? num(prev.airedAtWatch) : null;
      if (rating !== undefined) {
        e.rating = RATINGS.includes(rating) ? rating : null;
        e.ratedAt = e.rating ? num(ratedAt) || Date.now() : null;
      } else if (!keepRating) {
        e.rating = null;
        e.ratedAt = null;
      }
      delete e.newEpisodes;
      delete e.undo;
      if (e.ask === "rate") {
        delete e.ask;
        delete e.askAt;
      }
      pruneIfEmpty(state, e);
      return true;
    });
  },

  isWatched: (mediaType, id) => {
    const e = find(read(), mediaType, id);
    return Boolean(e && e.watchedAt);
  },

  // Watched titles, newest first.
  getWatched: () =>
    Object.values(read().titles)
      .filter((e) => e.watchedAt)
      .sort((a, b) => b.watchedAt - a.watchedAt)
      .map(copy),

  // A season of a series was finished (info: { at, count }) or is no longer
  // (info: null). The series itself is not marked watched by this.
  setSeason: (entry, season, info) => {
    const now = Date.now();
    mutate((state) => {
      const n = Number(season);
      if (!entry || entry.mediaType !== "tv" || !(n >= 1)) return false;
      const e = upsert(state, entry, now);
      if (!e) return false;
      const seasons = { ...(e.seasons || {}) };
      if (info) seasons[n] = { at: num(info.at) || now, count: num(info.count) || 0 };
      else if (seasons[n]) delete seasons[n];
      else return false;
      if (Object.keys(seasons).length) e.seasons = seasons;
      else delete e.seasons;
      pruneIfEmpty(state, e);
      return true;
    });
  },

  // Series with finished seasons that are not watched as a whole, most
  // recent first.
  getPartlyWatched: () =>
    Object.values(read().titles)
      .filter((e) => !e.watchedAt && e.seasons)
      .map((e) => ({ ...e, seasonAt: Math.max(...Object.values(e.seasons).map((s) => s.at)) }))
      .sort((a, b) => b.seasonAt - a.seasonAt),

  // rating: "loved", "liked", "disliked" or null to clear it. Rating a
  // title does not mark it watched. at restores an earlier rating time.
  setRating: (entry, rating, at = null) => {
    const now = Date.now();
    mutate((state) => {
      const e = upsert(state, entry, now);
      if (!e) return false;
      e.rating = RATINGS.includes(rating) ? rating : null;
      e.ratedAt = e.rating ? num(at) || now : null;
      pruneIfEmpty(state, e);
      return true;
    });
  },

  // Hidden means "don't show me this". It is not a dislike.
  setHidden: (entry, hidden) => {
    const now = Date.now();
    mutate((state) => {
      const e = upsert(state, entry, now);
      if (!e) return false;
      e.hidden = Boolean(hidden);
      pruneIfEmpty(state, e);
      return true;
    });
  },

  // Finish question state for a title: "finish" (did you finish it?),
  // "rate" (how was it?), "declined" (not yet) or null (nothing to ask).
  setAsk: (mediaType, id, kind, ctx = null) => {
    mutate((state) => {
      const e = find(state, mediaType, id);
      if (!e) return false;
      if (kind === "finish" && !state.settings.askFinish) return false;
      if (!ASK_KINDS.includes(kind)) {
        if (!e.ask) return false;
        delete e.ask;
        delete e.askAt;
        delete e.askCtx;
        pruneIfEmpty(state, e);
        return true;
      }
      if (e.ask === kind) return false;
      e.ask = kind;
      e.askAt = Date.now();
      if (ctx) e.askCtx = ctx;
      else delete e.askCtx;
      return true;
    });
  },

  // At most one question is shown at a time: the most recent one.
  getPendingAsk: () => {
    const state = read();
    let best = null;
    for (const e of Object.values(state.titles)) {
      if (e.ask !== "finish" && e.ask !== "rate") continue;
      if (e.ask === "finish" && !state.settings.askFinish) continue;
      if (!best || (e.askAt || 0) > (best.askAt || 0)) best = e;
    }
    return copy(best);
  },

  // Bookkeeping fields written by the migration and the new-episodes check.
  patch: (mediaType, id, fields) => {
    mutate((state) => {
      const e = find(state, mediaType, id);
      if (!e) return false;
      const allowed = ["title", "posterPath", "needsMeta", "metaFails", "newEpisodes", "airedCheckedAt", "airedAtWatch"];
      for (const f of allowed) {
        if (!(f in fields)) continue;
        if (fields[f] == null || fields[f] === false) delete e[f];
        else e[f] = fields[f];
      }
      if (e.title == null) e.title = "";
      if (e.posterPath === undefined) e.posterPath = null;
      if (e.airedAtWatch === undefined) e.airedAtWatch = null;
      return true;
    });
  },

  getSetting: (name) => read().settings[name],

  setSetting: (name, value) => {
    mutate((state) => {
      if (name !== "askFinish") return false;
      state.settings.askFinish = Boolean(value);
      return true;
    });
  },

  remove: (mediaType, id) => {
    mutate((state) => {
      const e = find(state, mediaType, id);
      if (!e) return false;
      delete state.titles[tasteKey(e.mediaType, e.id)];
      return true;
    });
  },

  getResetAt: () => read().resetAt || 0,

  // "Reset recommendations": clear ratings, hidden titles and open counts.
  // The watch history stays (so those titles are still never recommended),
  // but anything watched before now stops shaping picks. Rating a title
  // again brings it back as a signal.
  resetRecommendations: (now = Date.now()) => {
    mutate((state) => {
      state.resetAt = now;
      for (const k of Object.keys(state.titles)) {
        const e = state.titles[k];
        e.rating = null;
        e.ratedAt = null;
        e.hidden = false;
        e.openCount = 0;
        e.lastOpenedAt = null;
        if (!e.watchedAt && !e.seasons && !e.ask) delete state.titles[k];
      }
      return true;
    });
  },

  // Forget everything, watch history included. Does not re-import from
  // the older stores.
  reset: () => {
    const state = emptyState();
    state.imported = true;
    save(state);
  },

  subscribe: (handler) => {
    window.addEventListener(EVENT, handler);
    // Also fire when another tab mutates storage
    const storageHandler = (e) => {
      if (e.key === KEY || e.key === null) handler();
    };
    window.addEventListener("storage", storageHandler);
    return () => {
      window.removeEventListener(EVENT, handler);
      window.removeEventListener("storage", storageHandler);
    };
  },
};
