import React from "react";
import toast from "react-hot-toast";
import { hideRecommendation } from "../../utils/recommendations";

export const HOME_PICKS = 20;

// A pick from the engine in the shape MovieCard expects.
export const pickToCard = (p) => ({
  id: p.id,
  media_type: p.mediaType,
  title: p.title,
  poster_path: p.posterPath,
  backdrop_path: p.backdropPath,
  vote_average: p.voteAverage,
  release_date: p.date,
});

// "Not interested": hides that title only, with Undo. Not a dislike.
export const hideWithUndo = (pick) => {
  hideRecommendation(pick, true);
  toast(
    (t) =>
      React.createElement(
        "span",
        { className: "undo-toast" },
        "Hidden from your picks",
        React.createElement(
          "button",
          {
            type: "button",
            className: "undo-toast__btn",
            onClick: () => {
              hideRecommendation(pick, false);
              toast.dismiss(t.id);
            },
          },
          "Undo"
        )
      ),
    { duration: 6000 }
  );
};
