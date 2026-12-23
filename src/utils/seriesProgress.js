// When is a series watched? Only when every aired episode is marked and
// the last aired one was really finished (source "player" or "manual").
// Opening an episode marks it, so an open alone never completes a series.

import { tasteHistory } from "./tasteHistory";
import { watchedEpisodes, episodeSource } from "./watchedEpisodes";
import { markTitleWatched, queueFinishQuestion } from "./watchedActions";
import { mapLimit } from "./mapLimit";

const DAY = 24 * 60 * 60 * 1000;

// What has aired, from a TMDB series detail response. Season 0 (specials)
// and unaired episodes are ignored. Returns null when nothing has aired.
export const airedInfoFromDetail = (detail) => {
  if (!detail || !Array.isArray(detail.seasons)) return null;
  const perSeason = {};
  for (const s of detail.seasons) {
    if (s && s.season_number >= 1 && s.episode_count > 0) perSeason[s.season_number] = s.episode_count;
  }
  const numbers = Object.keys(perSeason).map(Number).sort((a, b) => a - b);
  if (numbers.length === 0) return null;

  let lastSeason = null;
  let lastEpisode = null;
  const last = detail.last_episode_to_air;
  const next = detail.next_episode_to_air;
  if (last && last.season_number >= 1 && last.episode_number >= 1) {
    lastSeason = last.season_number;
    lastEpisode = last.episode_number;
  } else if (next && next.season_number >= 1) {
    // The latest thing to air was a special: work back from what is next.
    if (next.episode_number > 1) {
      lastSeason = next.season_number;
      lastEpisode = next.episode_number - 1;
    } else {
      const before = numbers.filter((n) => n < next.season_number);
      if (before.length === 0) return null;
      lastSeason = before[before.length - 1];
      lastEpisode = perSeason[lastSeason];
    }
  } else if (last) {
    lastSeason = numbers[numbers.length - 1];
    lastEpisode = perSeason[lastSeason];
  } else {
    return null;
  }

  let count = lastEpisode;
  for (const n of numbers) if (n < lastSeason) count += perSeason[n];
  return { count, lastSeason, lastEpisode };
};

const parseEpKey = (k) => {
  const m = /^S(\d+)E(\d+)$/.exec(k);
  return m ? { season: Number(m[1]), episode: Number(m[2]) } : null;
};

// Marked episodes that count: aired, and not a special.
export const countAiredWatched = (episodes, aired) => {
  let n = 0;
  for (const k of Object.keys(episodes || {})) {
    const ep = parseEpKey(k);
    if (!ep || ep.season < 1) continue;
    if (ep.season < aired.lastSeason || (ep.season === aired.lastSeason && ep.episode <= aired.lastEpisode)) n += 1;
  }
  return n;
};

export const allAiredMarked = (episodes, aired) =>
  Boolean(aired) && aired.count > 0 && countAiredWatched(episodes, aired) >= aired.count;

export const isSeriesComplete = (episodes, aired) => {
  if (!allAiredMarked(episodes, aired)) return false;
  const src = episodeSource((episodes || {})[`S${aired.lastSeason}E${aired.lastEpisode}`]);
  return src === "player" || src === "manual";
};

// Aired info for the series whose detail page is open. Episodes can only
// be marked from that page, so nothing needs to be stored or fetched.
const known = new Map();

export const rememberSeries = (detail) => {
  if (!detail || detail.id == null) return;
  known.set(String(detail.id), {
    aired: airedInfoFromDetail(detail),
    title: detail.name || detail.title || "",
    posterPath: detail.poster_path || null,
  });
};

export const getAired = (seriesId) => known.get(String(seriesId))?.aired || null;

// Call after an episode is marked. Moves the series to Watched once it is
// complete. Returns true when it did.
export const evaluateSeries = (seriesId) => {
  const info = known.get(String(seriesId));
  if (!info || !info.aired) return false;
  const episodes = watchedEpisodes.getSeries(String(seriesId));
  if (!isSeriesComplete(episodes, info.aired)) return false;
  const e = tasteHistory.get("tv", seriesId);
  if (e && e.watchedAt && (e.airedAtWatch || 0) >= info.aired.count) return false;
  markTitleWatched(
    { id: seriesId, mediaType: "tv", title: info.title, posterPath: info.posterPath },
    { source: "auto", airedCount: info.aired.count }
  );
  tasteHistory.setAsk("tv", seriesId, "rate");
  return true;
};

// Call after an episode is unmarked: the series is no longer watched.
export const onEpisodeUnmarked = (seriesId) => {
  // Not a removal by the user, so a rating they gave stays.
  if (tasteHistory.isWatched("tv", seriesId)) tasteHistory.unmarkWatched("tv", seriesId, { keepRating: true });
};

// An embed gives no progress, so when one closes on the last aired episode
// with everything else marked, ask instead of assuming.
export const queueSeriesFinishQuestion = (seriesId, season, episode) => {
  const aired = getAired(seriesId);
  if (!aired || season !== aired.lastSeason || episode !== aired.lastEpisode) return false;
  const episodes = watchedEpisodes.getSeries(String(seriesId));
  if (!allAiredMarked(episodes, aired) || isSeriesComplete(episodes, aired)) return false;
  return queueFinishQuestion("tv", seriesId, { season, episode, airedCount: aired.count });
};

// Have watched series aired anything new? Run when the Watched tab opens:
// each series at most once a day, at most `limit` requests per visit.
// api.detail(mediaType, id, config) is injected so this stays testable.
export const checkNewEpisodes = async ({ api, now = Date.now(), limit = 10, concurrency = 5 }) => {
  const due = tasteHistory
    .getWatched()
    .filter((e) => e.mediaType === "tv" && now - (e.airedCheckedAt || 0) >= DAY)
    .sort((a, b) => (a.airedCheckedAt || 0) - (b.airedCheckedAt || 0))
    .slice(0, limit);
  if (due.length === 0) return { checked: 0, flagged: 0 };
  const results = await mapLimit(due, concurrency, (e) => api.detail("tv", e.id, { params: {} }));
  let checked = 0;
  let flagged = 0;
  results.forEach((r, i) => {
    // A failed or empty response: try again on a later visit.
    if (r.status !== "fulfilled" || !r.value || !Array.isArray(r.value.seasons)) return;
    const e = due[i];
    const aired = airedInfoFromDetail(r.value);
    const fields = { airedCheckedAt: now };
    if (aired) {
      // Marked from a card with no episode count yet: this is the baseline.
      if (e.airedAtWatch == null) fields.airedAtWatch = aired.count;
      else if (aired.count > e.airedAtWatch) {
        fields.newEpisodes = true;
        flagged += 1;
      }
    }
    tasteHistory.patch("tv", e.id, fields);
    checked += 1;
  });
  return { checked, flagged };
};
