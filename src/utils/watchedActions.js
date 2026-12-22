// Moving a title to Watched touches four stores at once: taste history,
// Continue Watching, My List and the resume position. These helpers keep
// them in step and make the whole move undoable.

import { tasteHistory } from "./tasteHistory";
import { continueWatching } from "./continueWatching";
import { watchlist } from "./watchlist";
import { playbackProgress } from "./playbackProgress";
import { watchedEpisodes } from "./watchedEpisodes";

// entry: { id, mediaType, title?, posterPath? }.
// keepResume leaves the resume position alone (the player clears it itself
// when it closes, so a source switch mid-credits can still resume).
export const markTitleWatched = (
  entry,
  { source = "manual", airedCount = null, keepResume = false, at = Date.now(), episode = null } = {}
) => {
  const { id, mediaType } = entry;
  const prev = tasteHistory.get(mediaType, id);
  const cw = continueWatching.locate(id, mediaType);
  const wl = watchlist.locate(id, mediaType);
  const meta = cw ? cw.entry : wl ? wl.entry : null;
  // Everything Undo needs, stored on the title so it survives navigation.
  const undo = {
    at,
    prev: prev && prev.watchedAt
      ? { watchedAt: prev.watchedAt, watchedSource: prev.watchedSource, airedAtWatch: prev.airedAtWatch }
      : null,
    // The rating at the time of the mark. Undo goes back to it, which also
    // clears a rating given after marking.
    rating: prev ? prev.rating : null,
    ratedAt: prev ? prev.ratedAt : null,
    cw,
    wl,
    progress: playbackProgress.entriesFor(mediaType, id),
  };
  // An episode record changed as part of this mark, with its earlier value.
  if (episode) undo.episode = episode;
  tasteHistory.markWatched(
    {
      id,
      mediaType,
      title: entry.title || (meta && meta.title) || "",
      posterPath: entry.posterPath || (meta && meta.posterPath) || null,
    },
    { source, airedCount, at, undo }
  );
  if (cw) continueWatching.remove(id, mediaType);
  if (wl) watchlist.remove(id, mediaType);
  if (!keepResume) playbackProgress.clearFor(mediaType, id);
  return undo;
};

// Restore My List, Continue Watching and the resume position together.
// Anything changed since the mark (for example in another tab) is newer
// and is kept as it is.
export const undoMarkWatched = (mediaType, id) => {
  const e = tasteHistory.get(mediaType, id);
  if (!e || !e.watchedAt) return false;
  const undo = e.undo;
  if (!undo) {
    tasteHistory.unmarkWatched(mediaType, id);
    return true;
  }
  // Marked again after this snapshot was taken: that mark is newer.
  if (e.watchedAt > undo.at) return false;
  tasteHistory.unmarkWatched(mediaType, id, {
    prev: undo.prev,
    rating: undo.rating || null,
    ratedAt: undo.ratedAt || null,
  });
  if (undo.wl && undo.wl.entry) watchlist.restore(undo.wl.entry, undo.wl.index);
  if (undo.cw && undo.cw.entry) continueWatching.restore(undo.cw.entry, undo.cw.index);
  playbackProgress.restore(undo.progress, undo.at);
  if (undo.episode) {
    const { season, episode, prev } = undo.episode;
    watchedEpisodes.setEpisode(String(id), season, episode, prev || null);
  }
  return true;
};

// "Remove from Watched": the title leaves the history and its rating is
// cleared. Returns what restoreWatched needs to put both back.
export const removeFromWatched = (mediaType, id) => {
  const e = tasteHistory.get(mediaType, id);
  if (!e || !e.watchedAt) return null;
  tasteHistory.unmarkWatched(mediaType, id);
  return e;
};

export const restoreWatched = (token) => {
  if (!token) return;
  const entry = { id: token.id, mediaType: token.mediaType, title: token.title, posterPath: token.posterPath };
  tasteHistory.markWatched(entry, {
    source: token.watchedSource,
    airedCount: token.airedAtWatch,
    at: token.watchedAt,
  });
  if (token.rating) tasteHistory.setRating(entry, token.rating, token.ratedAt);
};

// Ask "Did you finish X?" on the title's Continue Watching card. Only
// asked for titles the user has opened; never guesses anything.
export const queueFinishQuestion = (mediaType, id, ctx = null) => {
  const e = tasteHistory.get(mediaType, id);
  if (!e || e.ask === "declined") return false;
  if (e.watchedAt && !(ctx && ctx.airedCount > (e.airedAtWatch || 0))) return false;
  tasteHistory.setAsk(mediaType, id, "finish", ctx);
  return true;
};

// "Yes, finished": the user's word makes it watched, then ask how it was.
export const answerFinished = (mediaType, id) => {
  const e = tasteHistory.get(mediaType, id);
  if (!e) return;
  const ctx = e.askCtx || {};
  let episode = null;
  if (mediaType === "tv" && ctx.season && ctx.episode) {
    const prev = watchedEpisodes.getEpisodeMeta(String(id), ctx.season, ctx.episode);
    episode = { season: ctx.season, episode: ctx.episode, prev };
    watchedEpisodes.markWatched(String(id), ctx.season, ctx.episode, { source: "manual" });
  }
  markTitleWatched(
    { id, mediaType },
    { source: "manual", airedCount: mediaType === "tv" ? ctx.airedCount || null : null, episode }
  );
  tasteHistory.setAsk(mediaType, id, "rate");
};

// "Not yet": don't ask again until the title is opened again.
export const answerNotYet = (mediaType, id) => {
  tasteHistory.setAsk(mediaType, id, "declined");
};

// "How was it?" answered (rating) or skipped (null).
export const answerRating = (mediaType, id, rating) => {
  if (rating) tasteHistory.setRating({ id, mediaType }, rating);
  tasteHistory.setAsk(mediaType, id, null);
};
