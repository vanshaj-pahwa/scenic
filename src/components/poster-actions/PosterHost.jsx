import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import toast from "react-hot-toast";
import BookmarkButton from "../bookmark-button/BookmarkButton";
import RatingButtons, { ratingOption } from "../rating-buttons/RatingButtons";
import useTaste from "../../hooks/useTaste";
import { tasteHistory } from "../../utils/tasteHistory";
import { markTitleWatched, undoMarkWatched, removeFromWatched, restoreWatched } from "../../utils/watchedActions";
import "./poster-actions.scss";

const CheckIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"
       strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

// Below this poster width the choices no longer fit on the poster, so they
// open in a small bottom sheet instead.
const MIN_PROMPT_WIDTH = 150;
const PROMPT_MS = 8000;

// Only one "How was it?" is open at a time across the whole page.
let closeOpenPrompt = null;

// Wraps a poster card. The card's link is passed as children; the save and
// watched buttons are rendered beside it, never inside it, so they work
// with keyboards and screen readers. The poster must be the first thing in
// the card and use the 2:3 ratio (override with --poster-ratio).
//
// item: TMDB-shaped ({ id, title | name, poster_path, ... }).
// onHide: when given, the bar also offers "Not interested" (used on
// recommended cards). It hides that title only; it is not a dislike.
const PosterHost = ({ item, mediaType, className = "", children, onHide }) => {
  const id = item?.id;
  const title = item?.title || item?.name || "";
  const taste = useTaste(mediaType, id);
  const watched = Boolean(taste && taste.watchedAt);
  const rating = taste ? taste.rating : null;

  // null (closed), "marked" (just marked: offers Undo) or "edit" (reopened).
  const [prompt, setPrompt] = useState(null);
  const [asSheet, setAsSheet] = useState(false);
  const hostRef = useRef(null);
  const panelRef = useRef(null);
  const watchedBtnRef = useRef(null);
  const firstChoiceRef = useRef(null);

  const close = useCallback((refocus = false) => {
    setPrompt(null);
    if (refocus && watchedBtnRef.current) watchedBtnRef.current.focus();
  }, []);

  const open = (mode) => {
    if (closeOpenPrompt) closeOpenPrompt();
    const width = hostRef.current ? hostRef.current.getBoundingClientRect().width : 0;
    setAsSheet(width > 0 && width < MIN_PROMPT_WIDTH);
    setPrompt(mode);
  };

  // While open: Escape, a tap outside, or 8 seconds closes it. The title
  // stays watched either way.
  useEffect(() => {
    if (!prompt) return undefined;
    const closer = () => close(false);
    closeOpenPrompt = closer;
    if (firstChoiceRef.current) firstChoiceRef.current.focus({ preventScroll: true });
    const onKey = (e) => {
      if (e.key === "Escape") {
        close(true);
        return;
      }
      // Keep Tab inside the choices while they are open.
      if (e.key !== "Tab" || !panelRef.current) return;
      const items = panelRef.current.querySelectorAll("button");
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const inside = panelRef.current.contains(document.activeElement);
      if (e.shiftKey && (!inside || document.activeElement === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    const onDown = (e) => {
      const inPanel = panelRef.current && panelRef.current.contains(e.target);
      const onButton = watchedBtnRef.current && watchedBtnRef.current.contains(e.target);
      if (!inPanel && !onButton) close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    const timer = setTimeout(closer, PROMPT_MS);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
      clearTimeout(timer);
      if (closeOpenPrompt === closer) closeOpenPrompt = null;
    };
  }, [prompt, close]);

  if (id == null) return <div className={className}>{children}</div>;

  const entry = { id, mediaType, title, posterPath: item.poster_path || null };

  const handleWatched = () => {
    if (prompt) {
      close(false);
      return;
    }
    if (!watched) {
      markTitleWatched(entry, { source: "manual" });
      open("marked");
    } else {
      open("edit");
    }
  };

  const handleRate = (value) => {
    tasteHistory.setRating(entry, value);
    close(true);
  };

  const handleUndo = () => {
    if (prompt !== "edit") {
      // Straight after marking: put everything back as it was.
      undoMarkWatched(mediaType, id);
      close(true);
      return;
    }
    // Removing an older watch clears its rating too; Undo restores both.
    const token = removeFromWatched(mediaType, id);
    close(true);
    if (!token) return;
    toast(
      (t) => (
        <span className="undo-toast">
          Removed from Watched
          <button
            type="button"
            className="undo-toast__btn"
            onClick={() => {
              restoreWatched(token);
              toast.dismiss(t.id);
            }}
          >
            Undo
          </button>
        </span>
      ),
      { duration: 6000 }
    );
  };

  const rated = ratingOption(rating);
  const question = prompt === "edit" ? "Your rating" : "How was it?";

  const panel = prompt && (
    <div
      ref={panelRef}
      className={asSheet ? "poster-sheet" : "poster-prompt"}
      role="dialog"
      aria-label={`${question} ${title}`}
    >
      {asSheet && <p className="poster-sheet__name">{title}</p>}
      <p className="poster-prompt__title">{question}</p>
      <RatingButtons
        rating={rating}
        onRate={handleRate}
        layout={asSheet ? "row" : "stack"}
        label={`Rate ${title}`}
        firstRef={firstChoiceRef}
      />
      <button type="button" className="poster-prompt__undo" onClick={handleUndo}>
        {prompt === "edit" ? "Remove from Watched" : "Undo"}
      </button>
    </div>
  );

  return (
    <div
      ref={hostRef}
      className={`poster-host${watched ? " is-watched" : ""}${prompt ? " is-asking" : ""} ${className}`}
    >
      {children}
      <div className="poster-actions">
        <div className="poster-actions__bar">
          <BookmarkButton item={item} mediaType={mediaType} variant="bar" />
          {onHide && (
            <button
              type="button"
              className="hide-btn--bar"
              aria-label={`Not interested in ${title}`}
              title="Not interested"
              onClick={onHide}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
                   strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <line x1="5.6" y1="5.6" x2="18.4" y2="18.4" />
              </svg>
            </button>
          )}
          {watched && rated && (
            <span className="poster-actions__rating">
              <i className={rated.icon} aria-hidden="true"></i>
              <span className="poster-actions__sr">Rated: {rated.label}</span>
            </span>
          )}
          <button
            ref={watchedBtnRef}
            type="button"
            className={`watched-btn watched-btn--bar${watched ? " is-on" : ""}`}
            aria-pressed={watched}
            aria-label={watched ? `Watched: ${title}. Change rating or remove` : `Mark ${title} as watched`}
            title={watched ? "Watched" : "Mark as watched"}
            onClick={handleWatched}
          >
            <CheckIcon />
          </button>
        </div>
        {!asSheet && panel}
      </div>
      {asSheet && panel && createPortal(panel, document.body)}
    </div>
  );
};

export default PosterHost;
