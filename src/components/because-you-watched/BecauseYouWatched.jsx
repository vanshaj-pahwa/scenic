import React, { useMemo } from "react";
import { Swiper, SwiperSlide } from "swiper/react";
import { Navigation, Pagination } from "swiper/modules";
import "swiper/css";
import "swiper/css/navigation";
import "swiper/css/pagination";
import MovieCard from "../movie-card/MovieCard";
import useRecommendations, { useSeedRecommendations } from "../../hooks/useRecommendations";
import { remainingBudget } from "../../utils/recommendations";
import { tasteHistory } from "../../utils/tasteHistory";
import { pickToCard, hideWithUndo, HOME_PICKS } from "../picked-for-you/pickCard";
import "../movie-list/movie-list.scss";
import "./because-you-watched.scss";

const MIN_ITEMS = 4;

// "Because you watched X": picks from one title, fed by the recommendation
// engine. X is the title the user watched (or opened) most recently among
// the ones shaping their picks. Nothing here repeats "Picked for you",
// and it only spends what the main list left of the request budget.
const BecauseYouWatched = ({ limit = 20 }) => {
  const { loading, items, seeds } = useRecommendations();

  const seedKeys = seeds.map((s) => s.key).join(",");
  const source = useMemo(() => {
    let best = null;
    let bestAt = -1;
    for (const s of seeds) {
      const e = tasteHistory.get(s.mediaType, s.id);
      const at = e ? Math.max(e.watchedAt || 0, e.lastOpenedAt || 0, e.ratedAt || 0) : 0;
      if (at > bestAt) {
        best = s;
        bestAt = at;
      }
    }
    return best;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedKeys]);

  // Wait for the main list, so its leftover budget is known.
  const picks = useSeedRecommendations(!loading && source ? source.key : null, {
    budget: loading ? 0 : remainingBudget(),
  });

  if (!source || picks.items.length === 0) return null;
  const inMain = new Set(items.slice(0, HOME_PICKS).map((it) => it.key));
  const visible = new Set(items.map((it) => it.key));
  // items is already filtered for what was watched, saved or hidden since.
  const shown = picks.items
    .filter((it) => !inMain.has(it.key))
    .filter((it) => {
      const e = tasteHistory.get(it.mediaType, it.id);
      return !(e && (e.watchedAt || e.rating || e.hidden)) || visible.has(it.key);
    })
    .slice(0, limit);
  if (shown.length < MIN_ITEMS) return null;

  const prefix = source.kind === "saved" || source.kind === "opened" ? "More like" : "Because you watched";
  return (
    <div className="section mb-3">
      <div className="section__header mb-2">
        <h2>
          {prefix} <span className="because-title">{source.title}</span>
        </h2>
      </div>
      <div className="movie-list">
        <Swiper
          modules={[Navigation, Pagination]}
          spaceBetween={12}
          slidesPerView={2}
          slidesPerGroup={2}
          navigation
          pagination={{ clickable: true }}
          speed={500}
          breakpoints={{
            480: { slidesPerView: 3, slidesPerGroup: 3 },
            768: { slidesPerView: 4, slidesPerGroup: 3 },
            1024: { slidesPerView: 5, slidesPerGroup: 3 },
            1280: { slidesPerView: 6, slidesPerGroup: 3 },
          }}
        >
          {shown.map((pick) => (
            <SwiperSlide key={pick.key}>
              <MovieCard
                item={pickToCard(pick)}
                category={pick.mediaType}
                onHide={() => hideWithUndo(pick)}
              />
            </SwiperSlide>
          ))}
        </Swiper>
      </div>
    </div>
  );
};

export default BecauseYouWatched;
