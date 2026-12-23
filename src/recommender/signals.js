// Turn the stores into weighted taste signals. Pure: everything comes in
// as arguments, including the clock.

import { keyOf } from "./normalize.js";
import { dayStamp } from "./random.js";

const decay = (age, halfLife) => Math.pow(0.5, Math.max(0, age) / halfLife);

// taste: tasteHistory.getAll(). saved: watchlist.getAll().
// episodes: watchedEpisodes.getAll(). continueList: continueWatching.getAll().
// resetAt: activity before it stays in the history but is not a signal.
export const buildSignals = ({ taste = [], saved = [], episodes = {}, continueList = [], resetAt = 0, now, config }) => {
  const S = config.signals;
  const titles = new Map();
  const ensure = (mediaType, id, meta) => {
    const n = Number(id);
    if (!Number.isFinite(n) || (mediaType !== "movie" && mediaType !== "tv")) return null;
    const key = keyOf(mediaType, n);
    if (!titles.has(key)) titles.set(key, { key, id: n, mediaType, title: "", posterPath: null });
    const t = titles.get(key);
    if (meta && meta.title && !t.title) t.title = meta.title;
    if (meta && meta.posterPath && !t.posterPath) t.posterPath = meta.posterPath;
    return t;
  };

  const exclude = new Set();

  for (const e of taste) {
    const t = e && ensure(e.mediaType, e.id, e);
    if (!t) continue;
    t.taste = e;
    // Watched, rated or hidden titles are never recommended, even when
    // they no longer count as signals.
    if (e.watchedAt || e.rating || e.hidden) exclude.add(t.key);
  }
  for (const it of saved) {
    const t = it && ensure(it.mediaType, it.id, it);
    if (!t) continue;
    t.savedAt = Number.isFinite(it.addedAt) ? it.addedAt : now;
    exclude.add(t.key);
  }
  for (const it of continueList) {
    const t = it && ensure(it.mediaType, it.id, it);
    if (t) exclude.add(t.key);
  }
  for (const sid of Object.keys(episodes || {})) {
    const eps = (episodes[sid] && episodes[sid].episodes) || {};
    const stamps = Object.values(eps).map((r) => (r && Number.isFinite(r.watchedAt) ? r.watchedAt : 0));
    if (stamps.length === 0) continue;
    const t = ensure("tv", sid);
    if (!t) continue;
    exclude.add(t.key);
    const counted = stamps.filter((at) => at > resetAt);
    t.episodeCount = counted.length;
    t.episodeAt = counted.length ? Math.max(...counted) : 0;
  }

  // Unrated manual marks per day, for the bulk-marking cap.
  const perDay = {};
  for (const t of titles.values()) {
    const e = t.taste;
    if (e && e.watchedAt > resetAt && e.watchedSource === "manual" && !e.rating) {
      const d = dayStamp(e.watchedAt);
      perDay[d] = (perDay[d] || 0) + 1;
    }
  }

  const seeds = [];
  const dislikes = [];
  for (const t of titles.values()) {
    const e = t.taste || {};
    let weight = 0;
    let kind = null;
    if (e.hidden) continue; // "not interested" is neither a like nor a dislike
    if (e.rating) {
      // An explicit rating overrides every implicit signal.
      weight = S[e.rating] * decay(now - (e.ratedAt || now), S.ratingHalfLife);
      kind = e.rating;
    } else {
      let watched = 0;
      if (e.watchedAt > resetAt) {
        const n = e.watchedSource === "manual" ? perDay[dayStamp(e.watchedAt)] || 1 : 1;
        const scale = n > S.sameDayManualCap ? S.sameDayManualCap / n : 1;
        watched = S.watched * scale * decay(now - e.watchedAt, S.implicitHalfLife);
      }
      const eps = t.episodeCount >= S.episodesMin
        ? S.episodes * decay(now - t.episodeAt, S.implicitHalfLife)
        : 0;
      weight = Math.max(watched, eps);
      if (weight > 0) kind = watched >= eps ? "watched" : "episodes";
      if (t.savedAt) {
        weight += S.saved * decay(now - t.savedAt, S.implicitHalfLife);
        if (!kind) kind = "saved";
      }
      // Opened but not finished is a faint positive, never a dislike.
      if (weight === 0 && e.openCount > 0 && (e.lastOpenedAt || 0) > resetAt) {
        weight = S.opened * decay(now - e.lastOpenedAt, S.implicitHalfLife);
        kind = "opened";
      }
    }
    if (!kind || weight === 0) continue;
    const signal = { key: t.key, id: t.id, mediaType: t.mediaType, title: t.title, posterPath: t.posterPath, weight, kind };
    if (weight > 0) seeds.push(signal);
    else dislikes.push(signal);
  }
  seeds.sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : 1));
  dislikes.sort((a, b) => a.weight - b.weight || (a.key < b.key ? -1 : 1));
  return { seeds, dislikes, exclude };
};
