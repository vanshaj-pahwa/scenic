import React from "react";
import { Link } from "react-router-dom";
import { Swiper, SwiperSlide } from "swiper/react";
import { Navigation, Pagination } from "swiper/modules";
import "swiper/css";
import "swiper/css/navigation";
import "swiper/css/pagination";
import "../movie-list/movie-list.scss";
import MovieCard from "../movie-card/MovieCard";
import StarterPicker from "../starter-picker/StarterPicker";
import { CardRowSkeleton } from "../skeleton/Skeleton";
import useRecommendations from "../../hooks/useRecommendations";
import { pickToCard, hideWithUndo, HOME_PICKS } from "./pickCard";
import "./picked-for-you.scss";

// "Picked for you" on Home: the first 20 of the shared list.
const PickedForYou = () => {
  const { status, loading, items } = useRecommendations();

  if (!loading && status === "cold") {
    return (
      <div className="section mb-3">
        <StarterPicker />
      </div>
    );
  }
  if (!loading && items.length === 0) return null;

  const shown = items.slice(0, HOME_PICKS);
  return (
    <div className="section mb-3 picked-for-you">
      <div className="section__header mb-2">
        <h2>Picked for you</h2>
        <Link to="/my-list/watched" className="picked-for-you__all">See all</Link>
      </div>
      <div className="movie-list picked-for-you__row" aria-busy={loading}>
        {loading ? (
          <CardRowSkeleton />
        ) : (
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
                  reason={pick.reason}
                  highlight={pick.fresh}
                  onHide={() => hideWithUndo(pick)}
                />
              </SwiperSlide>
            ))}
          </Swiper>
        )}
      </div>
    </div>
  );
};

export default PickedForYou;
