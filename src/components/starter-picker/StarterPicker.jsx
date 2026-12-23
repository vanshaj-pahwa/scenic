import React, { useEffect, useState } from "react";
import tmdbApi from "../../api/tmdbApi";
import apiConfig from "../../api/apiConfig";
import { tasteHistory } from "../../utils/tasteHistory";
import "./starter-picker.scss";

const NEEDED = 3;

// Shown instead of recommendations when there is nothing to base them on.
// The user picks a few titles they liked (from one trending call) and the
// engine starts from those. Picking marks them as liked, not as watched.
const StarterPicker = ({ title = "Pick 3 you liked" }) => {
  const [options, setOptions] = useState(null);
  const [picked, setPicked] = useState({});

  useEffect(() => {
    let alive = true;
    Promise.resolve()
      .then(() => tmdbApi.trending("all", "week"))
      .then((res) => {
        if (!alive) return;
        const list = ((res && res.results) || [])
          .filter((it) => it && it.poster_path && (it.media_type === "movie" || it.media_type === "tv"))
          .slice(0, 12);
        setOptions(list);
      })
      .catch(() => alive && setOptions([]));
    return () => {
      alive = false;
    };
  }, []);

  if (options && options.length === 0) return null;

  const keyOf = (it) => `${it.media_type}:${it.id}`;
  const count = Object.keys(picked).length;
  const toggle = (it) =>
    setPicked((prev) => {
      const next = { ...prev };
      if (next[keyOf(it)]) delete next[keyOf(it)];
      else next[keyOf(it)] = it;
      return next;
    });
  const submit = () => {
    for (const it of Object.values(picked)) {
      tasteHistory.setRating(
        { id: it.id, mediaType: it.media_type, title: it.title || it.name || "", posterPath: it.poster_path },
        "liked"
      );
    }
  };

  return (
    <section className="starter-picker" aria-labelledby="starter-picker-title">
      <div className="starter-picker__head">
        <div>
          <h2 id="starter-picker-title">{title}</h2>
          <p>Tell us what you enjoyed and your picks start from there.</p>
        </div>
        <button
          type="button"
          className="starter-picker__go"
          disabled={count < NEEDED}
          onClick={submit}
        >
          {count < NEEDED ? `${count} of ${NEEDED} picked` : "Show my picks"}
        </button>
      </div>
      <div className="starter-picker__grid" role="group" aria-label="Titles to choose from">
        {(options || Array.from({ length: 12 })).map((it, i) =>
          it ? (
            <button
              key={keyOf(it)}
              type="button"
              className={`starter-picker__tile${picked[keyOf(it)] ? " is-on" : ""}`}
              aria-pressed={Boolean(picked[keyOf(it)])}
              aria-label={it.title || it.name}
              title={it.title || it.name}
              onClick={() => toggle(it)}
              style={{ backgroundImage: `url(${apiConfig.w500Image(it.poster_path)})` }}
            >
              {picked[keyOf(it)] && (
                <span className="starter-picker__check" aria-hidden="true">
                  <i className="bx bx-check"></i>
                </span>
              )}
            </button>
          ) : (
            <div key={i} className="starter-picker__tile skeleton" aria-hidden="true" />
          )
        )}
      </div>
    </section>
  );
};

export default StarterPicker;
