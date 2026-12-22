import React from "react";
import "./rating-buttons.scss";

export const RATING_OPTIONS = [
  { value: "loved", label: "Loved it", icon: "bx bxs-heart" },
  { value: "liked", label: "Liked it", icon: "bx bxs-like" },
  { value: "disliked", label: "Not for me", icon: "bx bxs-dislike" },
];

export const ratingOption = (value) => RATING_OPTIONS.find((o) => o.value === value) || null;

// Loved it / Liked it / Not for me. Each button toggles: pressing the
// current rating clears it. onRate receives the new rating or null.
const RatingButtons = ({ rating = null, onRate, layout = "row", label = "Your rating", firstRef }) => (
  <div className={`rating-buttons rating-buttons--${layout}`} role="group" aria-label={label}>
    {RATING_OPTIONS.map((o, i) => (
      <button
        key={o.value}
        ref={i === 0 ? firstRef : undefined}
        type="button"
        className={`rating-buttons__btn${rating === o.value ? " is-on" : ""}`}
        aria-pressed={rating === o.value}
        onClick={() => onRate?.(rating === o.value ? null : o.value)}
      >
        <i className={o.icon} aria-hidden="true"></i>
        <span>{o.label}</span>
      </button>
    ))}
  </div>
);

export default RatingButtons;
