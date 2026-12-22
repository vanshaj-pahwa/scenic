import React from "react";
import toast from "react-hot-toast";
import useTaste from "../../hooks/useTaste";
import { markTitleWatched, undoMarkWatched, removeFromWatched, restoreWatched } from "../../utils/watchedActions";
import "./watched-button.scss";

const CheckIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"
       strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

// A small check shown on posters that have no action bar (Trending, the
// provider row, collections), so watched titles are marked everywhere.
export const WatchedBadge = ({ mediaType, id }) => {
  const taste = useTaste(mediaType, id);
  if (!taste || !taste.watchedAt) return null;
  return (
    <span className="watched-badge">
      <CheckIcon />
      <span className="watched-badge__sr">Watched</span>
    </span>
  );
};

// Labelled toggle for the detail page. For a series it marks the whole
// series (no episode records are invented); airedCount records how many
// episodes had aired, so later seasons can be noticed.
const WatchedButton = ({ entry, airedCount = null, className = "" }) => {
  const taste = useTaste(entry?.mediaType, entry?.id);
  const watched = Boolean(taste && taste.watchedAt);
  if (!entry || entry.id == null) return null;
  const isSeries = entry.mediaType === "tv";

  const undoToast = (text, onUndo) =>
    toast(
      (t) => (
        <span className="undo-toast">
          {text}
          <button
            type="button"
            className="undo-toast__btn"
            onClick={() => {
              onUndo();
              toast.dismiss(t.id);
            }}
          >
            Undo
          </button>
        </span>
      ),
      { duration: 6000 }
    );

  const handleClick = () => {
    if (watched) {
      // Removing clears the rating too; Undo restores both.
      const token = removeFromWatched(entry.mediaType, entry.id);
      if (token) undoToast("Removed from Watched", () => restoreWatched(token));
      return;
    }
    markTitleWatched(entry, { source: "manual", airedCount });
    undoToast("Moved to Watched", () => undoMarkWatched(entry.mediaType, entry.id));
  };

  const offLabel = isSeries ? "Mark series as watched" : "Mark as watched";
  return (
    <button
      type="button"
      className={`watched-btn watched-btn--action${watched ? " is-on" : ""} ${className}`}
      aria-pressed={watched}
      aria-label={watched ? "Watched. Press to remove from Watched" : offLabel}
      onClick={handleClick}
    >
      <CheckIcon />
      <span>{watched ? "Watched" : offLabel}</span>
    </button>
  );
};

export default WatchedButton;
