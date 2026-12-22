// Rules for deciding that something was really watched. Pure functions, so
// the player and the tests share one definition.

// Reaching this fraction counts as finished: many people leave during the
// credits. Shared by movies and episodes.
export const WATCHED_FRACTION = 0.9;
// Seeking straight to the end must not count, so at least this much of the
// runtime has to have actually played.
export const MIN_PLAYED_FRACTION = 0.5;

const round1 = (n) => Math.round(n * 10) / 10;

// timeupdate fires about four times a second, and about once a second in a
// throttled tab. A step larger than this is a seek, not playback.
export const isPlaybackStep = (delta, rate = 1) =>
  Number.isFinite(delta) && delta > 0 && delta <= 2 * Math.max(1, rate || 1);

// Add the played span [from, to] to a sorted list of [start, end] ranges,
// merging overlaps so a rewound section is never counted twice.
export const addPlayed = (ranges, from, to) => {
  const list = Array.isArray(ranges) ? ranges : [];
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return list;
  const out = [];
  let a = from;
  let b = to;
  let placed = false;
  for (const r of list) {
    if (!Array.isArray(r) || !(r[1] > r[0])) continue;
    if (r[1] < a - 0.5) {
      out.push(r);
    } else if (r[0] > b + 0.5) {
      if (!placed) {
        out.push([round1(a), round1(b)]);
        placed = true;
      }
      out.push(r);
    } else {
      a = Math.min(a, r[0]);
      b = Math.max(b, r[1]);
    }
  }
  if (!placed) out.push([round1(a), round1(b)]);
  return out;
};

export const playedTotal = (ranges) =>
  (Array.isArray(ranges) ? ranges : []).reduce(
    (sum, r) => (Array.isArray(r) && r[1] > r[0] ? sum + (r[1] - r[0]) : sum),
    0
  );

// "watched": reached the end and really played enough of it.
// "ask": reached the end without enough playback, so ask the user instead.
// null: not there yet.
export const finishState = ({ time, duration, played, ended = false }) => {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const reached = ended || (Number.isFinite(time) && time / duration >= WATCHED_FRACTION);
  if (!reached) return null;
  return (played || 0) >= duration * MIN_PLAYED_FRACTION ? "watched" : "ask";
};
