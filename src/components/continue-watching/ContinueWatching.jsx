import React, { useEffect, useRef, useState } from "react";
import { Swiper, SwiperSlide } from "swiper/react";
import { Navigation, Pagination } from "swiper/modules";
import ContinueWatchingCard from "./ContinueWatchingCard";
import { continueWatching } from "../../utils/continueWatching";
import { watchedEpisodes } from "../../utils/watchedEpisodes";
import { tasteHistory } from "../../utils/tasteHistory";
import {
  markTitleWatched,
  answerFinished,
  answerNotYet,
  answerRating,
  undoMarkWatched,
} from "../../utils/watchedActions";
import "./continue-watching.scss";

const keyOf = (e) => `${e.mediaType}:${e.id}`;

// A series is done once every episode is watched; hide it from the row.
const isFinished = (entry) =>
  entry.mediaType === "tv" &&
  entry.totalEpisodes > 0 &&
  watchedEpisodes.getSeriesWatched(entry.id).size >= entry.totalEpisodes;

// Card data for a title that is no longer in Continue Watching (a movie
// that just moved to Watched still gets its "How was it?" card).
const cardFor = (taste) =>
  (taste.undo && taste.undo.cw && taste.undo.cw.entry) || {
    id: taste.id,
    mediaType: taste.mediaType,
    title: taste.title,
    posterPath: taste.posterPath,
  };

// How long "Moved to Watched" (with Undo) stays before the card leaves.
const DONE_MS = 6000;

// onHoldingChange tells the page whether an answered card is still on
// screen, so the row is not removed from under it.
const ContinueWatching = ({ onHoldingChange }) => {
  const [items, setItems] = useState(() => continueWatching.getAll());
  // The one finish question to show, if any.
  const [pending, setPending] = useState(() => tasteHistory.getPendingAsk());
  // A card being answered keeps its place even though the title has left
  // Continue Watching. Once it says "Moved to Watched" it stays a few
  // seconds for Undo, then leaves.
  const [held, setHeld] = useState({});
  const timers = useRef({});

  const release = (k) => {
    clearTimeout(timers.current[k]);
    delete timers.current[k];
    setHeld((prev) => {
      if (!prev[k]) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };

  useEffect(() => {
    for (const k of Object.keys(held)) {
      if (held[k].step === "done" && !timers.current[k]) {
        timers.current[k] = setTimeout(() => release(k), DONE_MS);
      }
    }
  }, [held]);

  useEffect(() => {
    const all = timers.current;
    return () => Object.values(all).forEach(clearTimeout);
  }, []);

  const holding = Object.keys(held).length > 0;
  useEffect(() => {
    if (onHoldingChange) onHoldingChange(holding);
  }, [holding, onHoldingChange]);
  const initialSlideRef = useRef(null);

  useEffect(() => {
    const sync = () => {
      setItems(continueWatching.getAll());
      setPending(tasteHistory.getPendingAsk());
    };
    sync();
    const offCw = continueWatching.subscribe(sync);
    const offWe = watchedEpisodes.subscribe(sync); // re-filter as episodes complete
    const offTaste = tasteHistory.subscribe(sync);
    return () => { offCw(); offWe(); offTaste(); };
  }, []);

  // One question at a time: while an answered card is still on screen, a
  // different title's question waits for the next visit.
  const heldKeys = Object.keys(held);
  const ask = pending && (heldKeys.length === 0 || held[keyOf(pending)]) ? pending : null;
  const pendingKey = ask ? keyOf(ask) : null;
  const visible = items.filter((e) => !isFinished(e) || keyOf(e) === pendingKey);
  const place = (entry, index) => {
    if (visible.some((e) => keyOf(e) === keyOf(entry))) return;
    visible.splice(Math.max(0, Math.min(index, visible.length)), 0, entry);
  };
  Object.values(held).forEach((h) => place(h.entry, h.index));
  if (ask && !held[pendingKey]) {
    const at = ask.undo && ask.undo.cw ? ask.undo.cw.index : 0;
    place(cardFor(ask), at);
  }
  if (visible.length === 0) return null;

  // Open the row on the card that is asking, so the question is not hidden
  // off to the side. Decided once; the row never moves by itself after that.
  if (initialSlideRef.current == null) {
    initialSlideRef.current = Math.max(0, visible.findIndex((e) => keyOf(e) === pendingKey));
  }

  const stepFor = (entry) => {
    const k = keyOf(entry);
    if (held[k]) return held[k].step;
    return k === pendingKey ? ask.ask : null;
  };

  const hold = (entry, step, extra = {}) => {
    const k = keyOf(entry);
    const index = visible.findIndex((e) => keyOf(e) === k);
    // Tell the page now, in the same update as the store change that
    // follows, or it would drop the row before this card can be held.
    if (onHoldingChange) onHoldingChange(true);
    setHeld((h) => ({ ...h, [k]: { ...h[k], entry, index: h[k] ? h[k].index : index, step, ...extra } }));
  };

  const handleFinished = (entry) => {
    hold(entry, "rate");
    answerFinished(entry.mediaType, entry.id);
  };
  // The check on a card: move the title to Watched, then ask how it was.
  // For a series this marks the whole series.
  const handleMarkWatched = (entry) => {
    hold(entry, "rate");
    markTitleWatched(entry, { source: "manual" });
  };
  const handleNotYet = (entry) => answerNotYet(entry.mediaType, entry.id);
  const handleRate = (entry, rating) => {
    hold(entry, "done");
    answerRating(entry.mediaType, entry.id, rating);
  };
  const handleUndo = (entry) => {
    const k = keyOf(entry);
    // Also takes the rating back to what it was before the mark.
    undoMarkWatched(entry.mediaType, entry.id);
    release(k);
  };

  return (
    <div className="continue-watching movie-list">
      <Swiper
        modules={[Navigation, Pagination]}
        spaceBetween={12}
        slidesPerView={1}
        slidesPerGroup={1}
        navigation
        pagination={{ clickable: true }}
        speed={500}
        initialSlide={initialSlideRef.current}
        breakpoints={{
          480: { slidesPerView: 1.5, slidesPerGroup: 1 },
          768: { slidesPerView: 2, slidesPerGroup: 2 },
          1024: { slidesPerView: 2.5, slidesPerGroup: 2 },
          1280: { slidesPerView: 3, slidesPerGroup: 2 },
        }}
      >
        {visible.map((entry) => (
          <SwiperSlide key={keyOf(entry)}>
            <ContinueWatchingCard
              entry={entry}
              step={stepFor(entry)}
              onFinished={handleFinished}
              onNotYet={handleNotYet}
              onRate={handleRate}
              onUndo={handleUndo}
              onMarkWatched={handleMarkWatched}
            />
          </SwiperSlide>
        ))}
      </Swiper>
    </div>
  );
};

export default ContinueWatching;
