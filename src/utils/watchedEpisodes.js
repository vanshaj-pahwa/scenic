// Watched-episode tracker for TV series. Stores both which episodes the
// user has marked complete and a pointer to the most-recently-opened one
// per series so Continue Watching can surface "S2 E5 - The Reckoning".
//
// Shape:
//   {
//     [seriesId]: {
//       episodes: { "S1E1": { watchedAt, source }, "S2E5": { watchedAt } },
//       lastWatched: { season, episode, episodeName, at }
//     }
//   }
//
// source says how an episode got marked: "open" (the player was opened on
// it), "player" (it really played to the end) or "manual" (the user said
// so). Records without a source count as "open".

const KEY = "scenic:watched-episodes";
const EVENT = "scenic:watched-episodes-changed";

const read = () => {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const write = (data) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    window.dispatchEvent(new CustomEvent(EVENT));
  } catch {
    /* ignore */
  }
};

const epKey = (season, episode) => `S${season}E${episode}`;

const SOURCE_RANK = { open: 0, player: 1, manual: 2 };
export const episodeSource = (record) =>
  record ? (SOURCE_RANK[record.source] != null ? record.source : "open") : null;
// A source is never downgraded: re-marking on open keeps "player".
const strongerSource = (prev, next) => {
  const a = episodeSource(prev) || "open";
  const b = SOURCE_RANK[next] != null ? next : "open";
  return prev && SOURCE_RANK[a] > SOURCE_RANK[b] ? a : b;
};

export const watchedEpisodes = {
  getAll: () => read(),

  // Episode records for one series, e.g. { "S1E1": { watchedAt, source } }
  getSeries: (seriesId) => read()[seriesId]?.episodes || {},

  isWatched: (seriesId, season, episode) => {
    const all = read();
    return Boolean(all[seriesId]?.episodes?.[epKey(season, episode)]);
  },

  // Toggle returns the new state (true = now watched, false = now unmarked)
  toggle: (seriesId, season, episode, meta = {}) => {
    const all = read();
    const series = all[seriesId] || { episodes: {}, lastWatched: null };
    const k = epKey(season, episode);
    if (series.episodes[k]) {
      delete series.episodes[k];
    } else {
      // Ticking the chip is the user saying they watched it.
      series.episodes[k] = { watchedAt: Date.now(), ...meta, source: "manual" };
    }
    all[seriesId] = series;
    write(all);
    return Boolean(all[seriesId].episodes[k]);
  },

  markWatched: (seriesId, season, episode, meta = {}) => {
    const all = read();
    const series = all[seriesId] || { episodes: {}, lastWatched: null };
    const k = epKey(season, episode);
    const prev = series.episodes[k];
    series.episodes[k] = {
      ...prev,
      watchedAt: Date.now(),
      ...meta,
      source: strongerSource(prev, meta.source),
    };
    all[seriesId] = series;
    write(all);
  },

  // Mark several episodes of one season in a single write. list:
  // [{ episode, episodeName, stillPath }]. Sources are never downgraded.
  markMany: (seriesId, season, list, source = "manual") => {
    const all = read();
    const series = all[seriesId] || { episodes: {}, lastWatched: null };
    const now = Date.now();
    for (const it of list || []) {
      const k = epKey(season, it.episode);
      const prev = series.episodes[k];
      const meta = {};
      if (it.episodeName) meta.episodeName = it.episodeName;
      if (it.stillPath) meta.stillPath = it.stillPath;
      series.episodes[k] = { ...prev, watchedAt: prev ? prev.watchedAt : now, ...meta, source: strongerSource(prev, source) };
    }
    all[seriesId] = series;
    write(all);
  },

  // All records of one season, e.g. { "S1E1": {...} }.
  getSeasonRecords: (seriesId, season) => {
    const eps = read()[seriesId]?.episodes || {};
    const prefix = `S${season}E`;
    const out = {};
    for (const k of Object.keys(eps)) if (k.startsWith(prefix)) out[k] = eps[k];
    return out;
  },

  // Replace the records of one season (an empty object clears it). Used to
  // unmark a season and to undo marking one.
  setSeasonRecords: (seriesId, season, records) => {
    const all = read();
    const series = all[seriesId] || { episodes: {}, lastWatched: null };
    const prefix = `S${season}E`;
    for (const k of Object.keys(series.episodes)) if (k.startsWith(prefix)) delete series.episodes[k];
    Object.assign(series.episodes, records || {});
    all[seriesId] = series;
    write(all);
  },

  // Put one episode record back as it was (null removes it). Used by Undo.
  setEpisode: (seriesId, season, episode, record) => {
    const all = read();
    const series = all[seriesId] || { episodes: {}, lastWatched: null };
    if (record) series.episodes[epKey(season, episode)] = record;
    else delete series.episodes[epKey(season, episode)];
    all[seriesId] = series;
    write(all);
  },

  // Update the last-watched pointer without necessarily marking the
  // episode complete. Use for "user clicked play but may not have
  // finished" semantics. stillPath lets Continue Watching show the
  // episode's own still instead of the series backdrop.
  trackOpen: (seriesId, season, episode, episodeName = "", stillPath = null) => {
    const all = read();
    const series = all[seriesId] || { episodes: {}, lastWatched: null };
    series.lastWatched = {
      season,
      episode,
      episodeName,
      stillPath,
      at: Date.now(),
    };
    all[seriesId] = series;
    write(all);
  },

  getLastWatched: (seriesId) => {
    const all = read();
    return all[seriesId]?.lastWatched || null;
  },

  // Number of episodes marked watched in a given season
  getSeasonProgress: (seriesId, season) => {
    const eps = read()[seriesId]?.episodes || {};
    const prefix = `S${season}E`;
    return Object.keys(eps).filter((k) => k.startsWith(prefix)).length;
  },

  // Set of all watched episode keys for a series, e.g. {"S1E1", "S1E2"}
  getSeriesWatched: (seriesId) => {
    const eps = read()[seriesId]?.episodes || {};
    return new Set(Object.keys(eps));
  },

  // Per-episode meta (episodeName, stillPath, watchedAt) for fallback when
  // lastWatched doesn't carry the still — happens when an episode was
  // marked via the toggle chip rather than the play click.
  getEpisodeMeta: (seriesId, season, episode) => {
    const eps = read()[seriesId]?.episodes || {};
    return eps[`S${season}E${episode}`] || null;
  },

  clearSeries: (seriesId) => {
    const all = read();
    if (all[seriesId]) {
      delete all[seriesId];
      write(all);
    }
  },

  subscribe: (handler) => {
    window.addEventListener(EVENT, handler);
    const storageHandler = (e) => {
      if (e.key === KEY) handler();
    };
    window.addEventListener("storage", storageHandler);
    return () => {
      window.removeEventListener(EVENT, handler);
      window.removeEventListener("storage", storageHandler);
    };
  },
};
