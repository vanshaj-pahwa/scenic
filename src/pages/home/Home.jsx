import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
// MovieList first: it fixes the order of the shared carousel and card
// styles, which the build checks across pages.
import MovieList from "../../components/movie-list/MovieList";
import { OutlineButton } from "../../components/button/Button";
import HeroSlide from "../../components/hero-slide/HeroSlide";
import TrendingRow from "../../components/trending-row/TrendingRow";
import OnlyOnProvider from "../../components/only-on-provider/OnlyOnProvider";
import HiddenGems from "../../components/hidden-gems/HiddenGems";
import ContinueWatching from "../../components/continue-watching/ContinueWatching";
import BecauseYouWatched from "../../components/because-you-watched/BecauseYouWatched";
import InfoTooltip from "../../components/info-tooltip/InfoTooltip";
import ConfirmDialog from "../../components/confirm-dialog/ConfirmDialog";
import PickedForYou from "../../components/picked-for-you/PickedForYou";
import { continueWatching } from "../../utils/continueWatching";
import FadeIn from "../../components/fade-in/FadeIn";
import tmdbApi, { category, movieType, tvType } from "../../api/tmdbApi";
import { tasteHistory } from "../../utils/tasteHistory";
import { hydrateTaste } from "../../utils/tasteMigration";
import "./Home.scss";

const Home = () => {
  // The row also shows when a finish question is waiting, even if the
  // title itself has already left Continue Watching.
  const rowHasContent = () =>
    continueWatching.getAll().length > 0 || Boolean(tasteHistory.getPendingAsk());
  const [hasContinue, setHasContinue] = useState(rowHasContent);
  // True while an answered card is still showing "Moved to Watched", so
  // the row is not removed from under it.
  const [holding, setHolding] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);

  useEffect(() => {
    const sync = () => setHasContinue(rowHasContent());
    sync();
    const offCw = continueWatching.subscribe(sync);
    const offTaste = tasteHistory.subscribe(sync);
    return () => { offCw(); offTaste(); };
  }, []);

  // Existing users: fill in titles for series known only by id.
  useEffect(() => {
    hydrateTaste({ api: tmdbApi }).catch(() => {});
  }, []);

  const handleClearContinue = () => setClearOpen(true);
  const confirmClear = () => {
    continueWatching.clear();
    setHasContinue(false);
    setClearOpen(false);
  };

  return (
    <div className="home-page">
      <ConfirmDialog
        open={clearOpen}
        title="Clear Continue Watching?"
        message="This removes every title from your Continue Watching row. Your saved My List items stay untouched."
        confirmLabel="Clear"
        cancelLabel="Cancel"
        destructive
        onConfirm={confirmClear}
        onCancel={() => setClearOpen(false)}
      />
      <HeroSlide />
      <div className="container">
        {(hasContinue || holding) && (
          <FadeIn delay={120}>
            <div className="section mb-3">
              <div className="section__header mb-2">
                <h2>Continue Watching</h2>
                <button
                  type="button"
                  className="continue-watching__clear"
                  onClick={handleClearContinue}
                  aria-label="Clear Continue Watching"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 6h18" />
                    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                  </svg>
                  Clear
                </button>
              </div>
              <ContinueWatching onHoldingChange={setHolding} />
            </div>
          </FadeIn>
        )}

        <FadeIn delay={125}>
          <PickedForYou />
        </FadeIn>

        <FadeIn delay={130}>
          <BecauseYouWatched />
        </FadeIn>

        <FadeIn delay={150}>
          <div className="section mb-3">
            <div className="section__header mb-2">
              <h2>Trending Today</h2>
            </div>
            <TrendingRow
              mediaType="all"
              timeWindow="day"
              limit={20}
              showRank={false}
            />
          </div>
        </FadeIn>

        <FadeIn delay={175}>
          <div className="section mb-3">
            <div className="section__header mb-2">
              <h2>Top 10 This Week</h2>
            </div>
            <TrendingRow mediaType="all" timeWindow="week" limit={10} />
          </div>
        </FadeIn>

        <FadeIn delay={200}>
          <div className="section mb-3">
            <OnlyOnProvider mediaType="all" limit={24} />
          </div>
        </FadeIn>

        <FadeIn delay={225}>
          <div className="section mb-3">
            <div className="section__header mb-2">
              <h2>
                Hidden Gems
                <InfoTooltip label="What are Hidden Gems?">
                  Highly rated movies and shows that most people haven't
                  seen yet. We pick titles rated above 7.5 out of 10,
                  with 80 to 800 reviews.
                </InfoTooltip>
              </h2>
            </div>
            <HiddenGems limit={24} />
          </div>
        </FadeIn>

        <FadeIn delay={200}>
          <div className="section mb-3">
            <div className="section__header mb-2">
              <h2>Popular Movies</h2>
              <Link to={`/movie/type/${movieType.popular}`}>
                <OutlineButton className="small">View more</OutlineButton>
              </Link>
            </div>
            <MovieList category={category.movie} type={movieType.popular} />
          </div>
        </FadeIn>

        <FadeIn delay={300}>
          <div className="section mb-3">
            <div className="section__header mb-2">
              <h2>Top Rated Movies</h2>
              <Link to={`/movie/type/${movieType.top_rated}`}>
                <OutlineButton className="small">View more</OutlineButton>
              </Link>
            </div>
            <MovieList category={category.movie} type={movieType.top_rated} />
          </div>
        </FadeIn>

        <FadeIn delay={400}>
          <div className="section mb-3">
            <div className="section__header mb-2">
              <h2>Popular TV</h2>
              <Link to={`/tv/type/${tvType.popular}`}>
                <OutlineButton className="small">View more</OutlineButton>
              </Link>
            </div>
            <MovieList category={category.tv} type={tvType.popular} />
          </div>
        </FadeIn>

        <FadeIn delay={500}>
          <div className="section mb-3">
            <div className="section__header mb-2">
              <h2>Top Rated TV</h2>
              <Link to={`/tv/type/${tvType.top_rated}`}>
                <OutlineButton className="small">View more</OutlineButton>
              </Link>
            </div>
            <MovieList category={category.tv} type={tvType.top_rated} />
          </div>
        </FadeIn>

        <FadeIn delay={600}>
          <div className="section mb-3">
            <div className="section__header mb-2">
              <h2>Popular Anime</h2>
              <Link to="/anime">
                <OutlineButton className="small">View more</OutlineButton>
              </Link>
            </div>
            <MovieList category={category.tv} type="anime" />
          </div>
        </FadeIn>

        <FadeIn delay={700}>
          <div className="section mb-3">
            <div className="section__header mb-2">
              <h2>Top Rated Anime</h2>
              <Link to="/anime">
                <OutlineButton className="small">View more</OutlineButton>
              </Link>
            </div>
            <MovieList category={category.tv} type="anime_top" />
          </div>
        </FadeIn>
      </div>
    </div>
  );
};

export default Home;
