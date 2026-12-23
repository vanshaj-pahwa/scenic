import React, { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import apiConfig from "../../api/apiConfig";
import MovieCard from "../../components/movie-card/MovieCard";
import GlassSelect from "../../components/glass-select/GlassSelect";
import ConfirmDialog from "../../components/confirm-dialog/ConfirmDialog";
import RatingButtons, { ratingOption } from "../../components/rating-buttons/RatingButtons";
import StarterPicker from "../../components/starter-picker/StarterPicker";
import { CardGridSkeleton } from "../../components/skeleton/Skeleton";
import { pickToCard, hideWithUndo } from "../../components/picked-for-you/pickCard";
import useRecommendations, { useSeedRecommendations } from "../../hooks/useRecommendations";
import { resetRecommendations } from "../../utils/recommendations";
import { tasteHistory } from "../../utils/tasteHistory";
import { removeFromWatched, restoreWatched } from "../../utils/watchedActions";
import { langName } from "../../recommender/genres.js";

const TYPE_FILTERS = [
  { value: "all", label: "All" },
  { value: "movie", label: "Movies" },
  { value: "tv", label: "Series" },
];
// Moods are groups of the engine's shared genre names.
const MOODS = [
  { value: "light", label: "Light", genres: ["Comedy", "Family", "Animation", "Romance", "Music"] },
  { value: "tense", label: "Tense", genres: ["Thriller", "Crime", "Mystery", "Horror"] },
  { value: "epic", label: "Epic", genres: ["Action", "Adventure", "Science Fiction", "Fantasy", "War"] },
  { value: "thoughtful", label: "Thoughtful", genres: ["Drama", "Documentary", "History"] },
];
const STRIP_PAGE = 30;
const keyOf = (e) => `${e.mediaType}:${e.id}`;

// "Recommended for you" at the top of the Watched tab. The strip of watched
// posters steers the picks: "Everything you've watched" shows the shared
// list (the same one Home shows the start of), and selecting a title shows
// what the engine picks because of that title alone.
const WatchedPicks = ({ watched }) => {
  const recs = useRecommendations();
  const [selected, setSelected] = useState(null);
  const [type, setType] = useState("all");
  const [lang, setLang] = useState(null);
  const [mood, setMood] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [askFinish, setAskFinish] = useState(() => tasteHistory.getSetting("askFinish") !== false);
  const [stripCount, setStripCount] = useState(STRIP_PAGE);
  const stripRef = useRef(null);
  const moreRef = useRef(null);
  const menuRef = useRef(null);

  const selectedEntry = selected ? watched.find((e) => keyOf(e) === selected) || null : null;
  // The selected title can leave the history (removed here or elsewhere).
  useEffect(() => {
    if (selected && !selectedEntry) setSelected(null);
  }, [selected, selectedEntry]);

  // version: a new rating can change the answer (Not for me means none).
  const seed = useSeedRecommendations(selectedEntry ? selected : null, {
    version: selectedEntry ? selectedEntry.rating || "" : "",
  });

  // Load more posters as the strip is scrolled.
  useEffect(() => {
    const node = moreRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((en) => en.isIntersecting)) setStripCount((n) => n + STRIP_PAGE);
      },
      { root: stripRef.current, rootMargin: "0px 200px 0px 0px" }
    );
    io.observe(node);
    return () => io.disconnect();
  }, [watched.length, stripCount]);

  // Keep the selected poster in view.
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const tile = strip.querySelector('[aria-pressed="true"]');
    if (tile && tile.scrollIntoView) tile.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const langOptions = useMemo(() => {
    const seen = new Map();
    for (const it of recs.items) if (it.lang) seen.set(it.lang, (seen.get(it.lang) || 0) + 1);
    return [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([value]) => ({ value, label: langName(value) }));
  }, [recs.items]);

  const everything = useMemo(() => {
    const moodGenres = mood ? MOODS.find((m) => m.value === mood).genres : null;
    return recs.items.filter(
      (it) =>
        (type === "all" || it.mediaType === type) &&
        (!lang || it.lang === lang) &&
        (!moodGenres || it.genres.some((g) => moodGenres.includes(g)))
    );
  }, [recs.items, type, lang, mood]);

  // Arrow keys move along the strip.
  const onStripKey = (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const tiles = [...stripRef.current.querySelectorAll("button.watched-strip__tile")];
    const at = tiles.indexOf(document.activeElement);
    if (at === -1) return;
    const to = tiles[at + (e.key === "ArrowRight" ? 1 : -1)];
    if (to) {
      e.preventDefault();
      to.focus();
    }
  };
  const scrollStrip = (dir) => {
    const strip = stripRef.current;
    if (strip) strip.scrollBy({ left: dir * strip.clientWidth * 0.8, behavior: "smooth" });
  };

  const removeSelected = () => {
    const token = removeFromWatched(selectedEntry.mediaType, selectedEntry.id);
    setSelected(null);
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

  const confirmReset = () => {
    setResetOpen(false);
    setSelected(null);
    resetRecommendations();
  };

  const toggleAsk = () => {
    tasteHistory.setSetting("askFinish", !askFinish);
    setAskFinish(!askFinish);
  };

  const showPicker = !selectedEntry && !recs.loading && recs.status === "cold";
  // Until the answer for the selected title is in, the grid that was on
  // screen (another title's picks, or everything) stays, dimmed.
  const seedPending = Boolean(selectedEntry) && (seed.seedKey !== selected || seed.loading);
  const items = !selectedEntry ? everything : seedPending ? (seed.items.length ? seed.items : everything) : seed.items;
  const loading = selectedEntry ? seedPending && items.length === 0 : recs.loading;
  const notForMe = selectedEntry && selectedEntry.rating === "disliked";
  const heading = selectedEntry ? `Because you watched ${selectedEntry.title || "this"}` : "Recommended for you";

  return (
    <section className="watched-picks" aria-labelledby="watched-picks-title">
      <ConfirmDialog
        open={resetOpen}
        title="Reset recommendations?"
        message="This clears your ratings and hidden titles. Your watch history stays, but it won't shape new picks."
        confirmLabel="Reset"
        cancelLabel="Cancel"
        destructive
        onConfirm={confirmReset}
        onCancel={() => setResetOpen(false)}
      />

      {watched.length > 0 && (
        <div className="watched-strip">
          <button type="button" className="watched-strip__nav watched-strip__nav--prev" aria-label="Scroll watched titles back" onClick={() => scrollStrip(-1)}>
            <i className="bx bx-chevron-left" aria-hidden="true"></i>
          </button>
          <div className="watched-strip__scroll" ref={stripRef} onKeyDown={onStripKey} role="group" aria-label="Watched titles. Pick one to see what it leads to">
            <button
              type="button"
              className={`watched-strip__tile watched-strip__tile--all${!selectedEntry ? " is-on" : ""}`}
              aria-pressed={!selectedEntry}
              onClick={() => setSelected(null)}
            >
              <span className="watched-strip__all">
                <i className="bx bx-grid-alt" aria-hidden="true"></i>
                Everything you've watched
              </span>
            </button>
            {watched.slice(0, stripCount).map((e) => {
              const on = selected === keyOf(e);
              const rated = ratingOption(e.rating);
              const name = e.title || "Untitled";
              return (
                <button
                  key={keyOf(e)}
                  type="button"
                  className={`watched-strip__tile${on ? " is-on" : ""}`}
                  aria-pressed={on}
                  aria-label={`${name}${rated ? `, ${rated.label}` : ""}`}
                  title={name}
                  // Selecting it again returns to everything.
                  onClick={() => setSelected(on ? null : keyOf(e))}
                >
                  <span
                    className="watched-strip__poster"
                    style={e.posterPath ? { backgroundImage: `url(${apiConfig.w500Image(e.posterPath)})` } : undefined}
                  >
                    {!e.posterPath && name.charAt(0)}
                  </span>
                  <span className="watched-strip__rating">
                    {rated ? <i className={rated.icon} aria-hidden="true"></i> : null}
                  </span>
                </button>
              );
            })}
            {watched.length > stripCount && <span ref={moreRef} className="watched-strip__more" aria-hidden="true" />}
          </div>
          <button type="button" className="watched-strip__nav watched-strip__nav--next" aria-label="Scroll watched titles forward" onClick={() => scrollStrip(1)}>
            <i className="bx bx-chevron-right" aria-hidden="true"></i>
          </button>
        </div>
      )}

      {showPicker ? (
        <StarterPicker />
      ) : (
        <>
          <div className="watched-picks__head">
            <h3 id="watched-picks-title">{heading}</h3>
            <div className="watched-picks__menu" ref={menuRef}>
              <button
                type="button"
                className="watched-picks__menu-btn"
                aria-haspopup="true"
                aria-expanded={menuOpen}
                aria-label="Recommendation settings"
                onClick={() => setMenuOpen((o) => !o)}
              >
                <i className="bx bx-dots-horizontal-rounded" aria-hidden="true"></i>
              </button>
              {menuOpen && (
                <div className="watched-picks__popover">
                  <button type="button" role="switch" aria-checked={askFinish} onClick={toggleAsk}>
                    <span>Ask if I finished a title</span>
                    <span className={`watched-picks__switch${askFinish ? " is-on" : ""}`} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setResetOpen(true);
                    }}
                  >
                    Reset recommendations
                  </button>
                </div>
              )}
            </div>
          </div>

          {selectedEntry ? (
            <div className="watched-picks__controls">
              <RatingButtons
                rating={selectedEntry.rating}
                onRate={(value) => tasteHistory.setRating(selectedEntry, value)}
                label={`Rate ${selectedEntry.title}`}
              />
              {!selectedEntry.partial && (
                <button type="button" className="watched-picks__remove" onClick={removeSelected}>
                  Remove from watched
                </button>
              )}
            </div>
          ) : (
            <div className="watched-picks__controls">
              <div className="my-list__filters" role="group" aria-label="Show">
                {TYPE_FILTERS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    className={`my-list__filter${type === f.value ? " is-on" : ""}`}
                    aria-pressed={type === f.value}
                    onClick={() => setType(f.value)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              {langOptions.length > 1 && (
                <GlassSelect options={langOptions} value={lang} onChange={(v) => setLang(v || null)} placeholder="Any language" ariaLabel="Language" />
              )}
              <GlassSelect options={MOODS} value={mood} onChange={(v) => setMood(v || null)} placeholder="Any mood" ariaLabel="Mood" />
            </div>
          )}

          {notForMe && !seedPending ? (
            <p className="watched-picks__note">
              You rated {selectedEntry.title || "this title"} "Not for me", so nothing is picked because of it.
            </p>
          ) : loading ? (
            <CardGridSkeleton count={12} />
          ) : items.length === 0 ? (
            <p className="watched-picks__note">
              {selectedEntry
                ? "Nothing to suggest from this title yet."
                : recs.items.length > 0
                  ? "Nothing matches these filters."
                  : "No picks yet. Rate a few watched titles and they will appear here."}
            </p>
          ) : (
            <div className={`my-list__grid watched-picks__grid${seedPending ? " is-loading" : ""}`} aria-busy={seedPending}>
              {items.map((pick) => (
                <MovieCard
                  key={pick.key}
                  item={pickToCard(pick)}
                  category={pick.mediaType}
                  reason={pick.reason}
                  highlight={pick.fresh}
                  onHide={() => hideWithUndo(pick)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
};

export default WatchedPicks;
