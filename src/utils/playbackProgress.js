// Resume-playback memory. Stores the last position per movie / episode so the
// player can pick up where the user left off, and exposes a fraction for the
// progress bars on Continue Watching cards. Cleared once a title is finished.

const STORE = "scenic:playback-progress";
const MAX_ITEMS = 200;

const read = () => {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(STORE) || "{}");
  } catch {
    return {};
  }
};

const write = (data) => {
  try {
    const keys = Object.keys(data);
    if (keys.length > MAX_ITEMS) {
      keys.sort((a, b) => (data[a].at || 0) - (data[b].at || 0));
      for (const k of keys.slice(0, keys.length - MAX_ITEMS)) delete data[k];
    }
    localStorage.setItem(STORE, JSON.stringify(data));
  } catch {
    /* ignore */
  }
};

export const progressKey = (media) => {
  if (!media?.id) return null;
  return media.type === "tv"
    ? `tv:${media.id}:S${media.season}E${media.episode}`
    : `movie:${media.id}`;
};

export const playbackProgress = {
  get: (key) => (key ? read()[key] || null : null),

  // played: [start, end] ranges that really played (see watchRules).
  save: (key, time, duration, played) => {
    if (!key || !Number.isFinite(time) || !Number.isFinite(duration) || duration < 1) return;
    const data = read();
    data[key] = { time, duration, at: Date.now() };
    if (Array.isArray(played) && played.length) data[key].played = played;
    write(data);
  },

  // All resume records of a title (one for a movie, one per episode for a
  // series), keyed as stored.
  entriesFor: (mediaType, id) => {
    const data = read();
    const out = {};
    for (const k of Object.keys(data)) {
      if (mediaType === "tv" ? k.startsWith(`tv:${id}:`) : k === `movie:${id}`) out[k] = data[k];
    }
    return out;
  },

  clearFor: (mediaType, id) => {
    const data = read();
    let changed = false;
    for (const k of Object.keys(data)) {
      if (mediaType === "tv" ? k.startsWith(`tv:${id}:`) : k === `movie:${id}`) {
        delete data[k];
        changed = true;
      }
    }
    if (changed) write(data);
  },

  // Put records back after an undo. A record written since `since` (for
  // example from another tab) is newer, so it is kept.
  restore: (entries, since = 0) => {
    const data = read();
    let changed = false;
    for (const k of Object.keys(entries || {})) {
      if (data[k] && (data[k].at || 0) > since) continue;
      data[k] = entries[k];
      changed = true;
    }
    if (changed) write(data);
  },

  clear: (key) => {
    if (!key) return;
    const data = read();
    if (data[key]) {
      delete data[key];
      write(data);
    }
  },

  // 0..1 watched fraction for a media descriptor (0 when unknown/finished).
  fraction: (media) => {
    const p = playbackProgress.get(progressKey(media));
    return p && p.duration ? Math.min(1, p.time / p.duration) : 0;
  },
};
