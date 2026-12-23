import React, { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { detailPath } from "../../utils/slug";
import toast from "react-hot-toast";
import { watchlist } from "../../utils/watchlist";
import { buildShareText } from "../../utils/shareList";
// Import order matters here: the build keeps one stylesheet order across
// pages (card styles, then the tooltip, then the picks section).
import "../../components/movie-card/MovieCard";
import InfoTooltip from "../../components/info-tooltip/InfoTooltip";
import WatchedPicks from "./WatchedPicks";
import PosterHost from "../../components/poster-actions/PosterHost";
import { ShareIcon, CheckIcon } from "../../assets/icons/ShareIcon";
import GlassSelect from "../../components/glass-select/GlassSelect";
import apiConfig from "../../api/apiConfig";
import tmdbApi from "../../api/tmdbApi";
import { tasteHistory } from "../../utils/tasteHistory";
import { hydrateTaste } from "../../utils/tasteMigration";
import { checkNewEpisodes } from "../../utils/seriesProgress";
import { ratingOption } from "../../components/rating-buttons/RatingButtons";
import "./my-list.scss";

const formatYear = (date) => {
  if (!date) return null;
  try {
    return new Date(date).getFullYear();
  } catch {
    return null;
  }
};

const ListCard = ({ item }) => {
  const link = detailPath(item.mediaType, item.id, item.title || item.name);
  const bg = apiConfig.w500Image(item.posterPath || item.backdropPath);
  const year = formatYear(item.releaseDate);

  // Reconstruct an item shape the poster buttons expect
  const toggleItem = {
    id: item.id,
    media_type: item.mediaType,
    title: item.title,
    poster_path: item.posterPath,
    backdrop_path: item.backdropPath,
    vote_average: item.voteAverage,
    release_date: item.releaseDate,
  };

  return (
    <PosterHost item={toggleItem} mediaType={item.mediaType} className="my-list__card-wrap">
    <Link to={link} className="my-list__card-link">
      <div className="my-list__card">
        <div
          className="my-list__poster"
          style={bg ? { backgroundImage: `url(${bg})` } : {}}
        >
          {!bg && (
            <span className="my-list__poster-fallback">
              {item.title?.charAt(0) || "?"}
            </span>
          )}
          <span className={`my-list__badge my-list__badge--${item.mediaType}`}>
            {item.mediaType === "tv" ? "Series" : "Movie"}
          </span>
          {item.voteAverage ? (
            <span className="my-list__rating">
              <i className="bx bxs-star"></i>
              {item.voteAverage.toFixed(1)}
            </span>
          ) : null}
        </div>
        <div className="my-list__meta">
          <h3>{item.title}</h3>
          {year && <p>{year}</p>}
        </div>
      </div>
    </Link>
    </PosterHost>
  );
};

const SORT_OPTIONS = [
  { value: "recent", label: "Recently watched" },
  { value: "title", label: "Title" },
  { value: "rating", label: "My rating" },
];
const TYPE_FILTERS = [
  { value: "all", label: "All" },
  { value: "movie", label: "Movies" },
  { value: "tv", label: "Series" },
];
const RATING_ORDER = { loved: 0, liked: 1, disliked: 3 };
const ratingRank = (e) => (e.rating in RATING_ORDER ? RATING_ORDER[e.rating] : 2);

const monthLabel = (at) =>
  new Date(at).toLocaleDateString(undefined, { month: "long", year: "numeric" });
const dayLabel = (at) =>
  new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });

// "Season 1", "Seasons 1, 2"
const seasonsLabel = (seasons) => {
  const ns = Object.keys(seasons || {}).map(Number).sort((a, b) => a - b);
  return `${ns.length === 1 ? "Season" : "Seasons"} ${ns.join(", ")}`;
};

// A series with finished seasons sits in the history too, dated by its
// latest season, until the whole series is watched.
const historyOf = () =>
  [
    ...tasteHistory.getWatched(),
    ...tasteHistory.getPartlyWatched().map((e) => ({ ...e, partial: true, watchedAt: e.seasonAt })),
  ].sort((a, b) => b.watchedAt - a.watchedAt);

// One watched title. The poster bar's check reopens the rating choices and
// "Remove from Watched".
const WatchedCard = ({ entry }) => {
  const title = entry.title || (entry.mediaType === "tv" ? "Series" : "Movie");
  const link = detailPath(entry.mediaType, entry.id, entry.title);
  const bg = entry.posterPath ? apiConfig.w500Image(entry.posterPath) : null;
  const rated = ratingOption(entry.rating);
  const item = { id: entry.id, media_type: entry.mediaType, title: entry.title, poster_path: entry.posterPath };
  return (
    <PosterHost item={item} mediaType={entry.mediaType} className="my-list__card-wrap my-list__card-wrap--history">
      <Link to={link} className="my-list__card-link">
        <div className="my-list__card">
          <div className="my-list__poster" style={bg ? { backgroundImage: `url(${bg})` } : {}}>
            {!bg && <span className="my-list__poster-fallback">{title.charAt(0)}</span>}
            <span className={`my-list__badge my-list__badge--${entry.mediaType}`}>
              {entry.mediaType === "tv" ? "Series" : "Movie"}
            </span>
            {entry.newEpisodes && <span className="my-list__new">New episodes</span>}
          </div>
          <div className="my-list__meta">
            <h3>{title}</h3>
            <p>
              {entry.partial ? `${seasonsLabel(entry.seasons)} watched` : `Watched ${dayLabel(entry.watchedAt)}`}
              {rated ? ` \u00b7 ${rated.label}` : ""}
            </p>
          </div>
        </div>
      </Link>
    </PosterHost>
  );
};

const WatchedTab = ({ watched }) => {
  const [type, setType] = useState("all");
  const [sort, setSort] = useState("recent");
  const [query, setQuery] = useState("");

  // Fill in titles for series known only by id, and look for new episodes
  // of watched series (each at most once a day, ten per visit).
  useEffect(() => {
    hydrateTaste({ api: tmdbApi }).catch(() => {});
    checkNewEpisodes({ api: tmdbApi }).catch(() => {});
  }, []);

  const movies = watched.filter((e) => e.mediaType === "movie").length;
  const series = watched.filter((e) => e.mediaType === "tv" && !e.partial).length;
  const partly = watched.filter((e) => e.partial).length;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = watched.filter(
      (e) => (type === "all" || e.mediaType === type) && (!q || (e.title || "").toLowerCase().includes(q))
    );
    if (sort === "title") list.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
    else if (sort === "rating") list.sort((a, b) => ratingRank(a) - ratingRank(b) || b.watchedAt - a.watchedAt);
    return list; // already newest first
  }, [watched, type, sort, query]);

  // Newest first reads best grouped by month.
  const groups = useMemo(() => {
    if (sort !== "recent") return [{ label: null, items: shown }];
    const out = [];
    for (const e of shown) {
      const label = monthLabel(e.watchedAt);
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(e);
      else out.push({ label, items: [e] });
    }
    return out;
  }, [shown, sort]);

  if (watched.length === 0) {
    return (
      <>
      {/* With nothing watched, the picks still work from ratings, and the
          starter picker gets them going. */}
      <WatchedPicks watched={watched} />
      <div className="my-list__empty">
        <p className="my-list__empty-headline">Nothing watched yet</p>
        <p className="my-list__empty-sub">
          Titles land here when you finish them in the player, or when you tap
          the check on any poster. For a series you can also mark a single
          season from its page. Rate them and your picks get better.
        </p>
        <Link to="/" className="my-list__empty-cta">Browse Movies &amp; Series</Link>
      </div>
      </>
    );
  }

  return (
    <>
      <WatchedPicks watched={watched} />
      <h3 className="my-list__section-title">All watched</h3>
      <p className="my-list__totals">
        {movies} {movies === 1 ? "movie" : "movies"} watched
        <span className="my-list__count-sep">{"\u00b7"}</span>
        {series} series completed
        {partly > 0 && (
          <>
            <span className="my-list__count-sep">{"\u00b7"}</span>
            {partly} in progress
          </>
        )}
      </p>
      <div className="my-list__controls">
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
        <input
          type="search"
          className="my-list__search"
          placeholder="Search watched"
          aria-label="Search watched titles"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <GlassSelect
          options={SORT_OPTIONS}
          value={sort}
          onChange={(val) => setSort(val || "recent")}
          ariaLabel="Sort watched titles"
          clearable={false}
          className="my-list__sort"
        />
      </div>
      {shown.length === 0 ? (
        <p className="my-list__none">Nothing matches.</p>
      ) : (
        groups.map((g) => (
          <section key={g.label || "all"} className="my-list__group">
            {g.label && <h3 className="my-list__month">{g.label}</h3>}
            <div className="my-list__grid">
              {g.items.map((e) => (
                <WatchedCard key={`${e.mediaType}:${e.id}`} entry={e} />
              ))}
            </div>
          </section>
        ))
      )}
    </>
  );
};

const MyList = () => {
  const { pathname } = useLocation();
  const tab = pathname.replace(/\/+$/, "").endsWith("/watched") ? "watched" : "towatch";
  const [items, setItems] = useState(() => watchlist.getAll());
  const [watched, setWatched] = useState(historyOf);
  const [shareSuccess, setShareSuccess] = useState(false);

  useEffect(() => {
    const sync = () => setItems(watchlist.getAll());
    sync();
    return watchlist.subscribe(sync);
  }, []);

  useEffect(() => {
    const sync = () => setWatched(historyOf());
    sync();
    return tasteHistory.subscribe(sync);
  }, []);

  const handleShare = async () => {
    if (!items.length) return;
    const text = buildShareText(items);
    const flash = () => {
      setShareSuccess(true);
      setTimeout(() => setShareSuccess(false), 1400);
    };
    if (navigator.share) {
      try {
        await navigator.share({ title: "My Scenic watchlist", text });
        flash();
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.success("List link copied to clipboard");
      flash();
    } catch {
      toast.error("Could not copy link");
    }
  };

  const movies = items.filter((it) => it.mediaType === "movie").length;
  const series = items.length - movies;
  const countParts = [];
  if (movies > 0) countParts.push(`${movies} ${movies === 1 ? "Movie" : "Movies"}`);
  if (series > 0) countParts.push(`${series} Series`);

  return (
    <div className="my-list-page">
      <div className="container">
        <header className="section__header my-list__header">
          <div className="my-list__title">
            <h2>My List</h2>
            <InfoTooltip label="About My List">
              Your list and watch history are saved on this browser only. Since
              Scenic doesn't ask you to sign up, they won't appear on other
              devices or browsers. Clearing site data will erase them.
            </InfoTooltip>
          </div>
          {tab === "towatch" && items.length > 0 && (
            <div className="my-list__actions">
              <span className="my-list__count">
                {countParts.map((p, i) => (
                  <React.Fragment key={p}>
                    {i > 0 && <span className="my-list__count-sep">{"\u00b7"}</span>}
                    {p}
                  </React.Fragment>
                ))}
              </span>
              <button
                type="button"
                className={`my-list__share${shareSuccess ? " is-success" : ""}`}
                onClick={handleShare}
                aria-label={shareSuccess ? "List link copied" : "Share my list"}
              >
                {shareSuccess ? <CheckIcon /> : <ShareIcon />}
                <span>{shareSuccess ? "Copied" : "Share list"}</span>
              </button>
            </div>
          )}
        </header>

        <nav className="my-list__tabs" aria-label="My List sections">
          <Link
            to="/my-list"
            className={`my-list__tab${tab === "towatch" ? " is-on" : ""}`}
            aria-current={tab === "towatch" ? "page" : undefined}
          >
            To watch
            <span className="my-list__tab-count">{items.length}</span>
          </Link>
          <Link
            to="/my-list/watched"
            className={`my-list__tab${tab === "watched" ? " is-on" : ""}`}
            aria-current={tab === "watched" ? "page" : undefined}
          >
            Watched
            <span className="my-list__tab-count">{watched.length}</span>
          </Link>
        </nav>

        {tab === "watched" ? (
          <WatchedTab watched={watched} />
        ) : items.length === 0 ? (
          <div className="my-list__empty">
            <p className="my-list__empty-headline">Nothing saved yet</p>
            <p className="my-list__empty-sub">
              Tap the bookmark on any poster to save it here.
            </p>
            <Link to="/" className="my-list__empty-cta">Browse Movies &amp; Series</Link>
          </div>
        ) : (
          <div className="my-list__grid">
            {items.map((it) => (
              <ListCard key={`${it.mediaType}:${it.id}`} item={it} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default MyList;
