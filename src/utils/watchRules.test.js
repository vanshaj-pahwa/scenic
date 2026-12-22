import { addPlayed, playedTotal, isPlaybackStep, finishState, WATCHED_FRACTION } from "./watchRules";

// Feed a list of timeupdate positions through the same steps the player uses.
const play = (positions, rate = 1, ranges = []) => {
  let last = null;
  let out = ranges;
  for (const t of positions) {
    if (last != null && isPlaybackStep(t - last, rate)) out = addPlayed(out, last, t);
    last = t;
  }
  return out;
};
const steps = (from, to, step = 0.25) => {
  const out = [];
  for (let t = from; t <= to + 1e-9; t += step) out.push(Math.round(t * 100) / 100);
  return out;
};

describe("finishState", () => {
  const duration = 6000;
  test("89% is not finished, 90% is", () => {
    expect(finishState({ time: duration * 0.89, duration, played: duration })).toBe(null);
    expect(finishState({ time: duration * WATCHED_FRACTION, duration, played: duration })).toBe("watched");
  });
  test("seeking straight to the end asks instead of marking", () => {
    expect(finishState({ time: duration * 0.97, duration, played: 20 })).toBe("ask");
    expect(finishState({ time: duration, duration, played: 20, ended: true })).toBe("ask");
  });
  test("exactly half played is enough, just under is not", () => {
    expect(finishState({ time: 5500, duration, played: 3000 })).toBe("watched");
    expect(finishState({ time: 5500, duration, played: 2999 })).toBe("ask");
  });
  test("unknown duration never finishes", () => {
    expect(finishState({ time: 10, duration: NaN, played: 10 })).toBe(null);
    expect(finishState({ time: 10, duration: 0, played: 10, ended: true })).toBe(null);
  });
});

describe("played seconds", () => {
  test("leaving during the credits counts: played to 92% then closed", () => {
    const duration = 1000;
    const ranges = play(steps(0, 920));
    expect(playedTotal(ranges)).toBeCloseTo(920, 0);
    expect(finishState({ time: 920, duration, played: playedTotal(ranges) })).toBe("watched");
  });
  test("a seek adds nothing", () => {
    const ranges = play([...steps(0, 10), 900, ...steps(900.25, 910)]);
    expect(playedTotal(ranges)).toBeCloseTo(20, 0);
  });
  test("pauses add nothing", () => {
    // Ranges are stored to 0.1s, so compare with the same run unpaused.
    const paused = play([1, 1.25, 1.5, 1.5, 1.5, 1.5, 1.75]);
    const straight = play([1, 1.25, 1.5, 1.75]);
    expect(playedTotal(paused)).toBe(playedTotal(straight));
    expect(playedTotal(paused)).toBeLessThan(1);
  });
  test("2x speed counts media time, not wall time", () => {
    const ranges = play(steps(0, 600, 0.5), 2);
    expect(playedTotal(ranges)).toBeCloseTo(600, 0);
  });
  test("a throttled tab at 2x still counts (2s steps)", () => {
    expect(playedTotal(play(steps(0, 100, 2), 2))).toBeCloseTo(100, 0);
    // The same step at 1x is too big to be playback.
    expect(isPlaybackStep(2.5, 1)).toBe(false);
  });
  test("rewinding does not count the same section twice", () => {
    const ranges = play([...steps(0, 100), 40, ...steps(40.25, 100)]);
    expect(playedTotal(ranges)).toBeCloseTo(100, 0);
    expect(ranges).toHaveLength(1);
  });
  test("separate sections stay separate and merge when joined", () => {
    let r = addPlayed([], 0, 10);
    r = addPlayed(r, 50, 60);
    expect(r).toEqual([[0, 10], [50, 60]]);
    r = addPlayed(r, 10, 50);
    expect(r).toEqual([[0, 60]]);
  });
  test("carries over between sittings", () => {
    const first = play(steps(0, 300));
    const second = play(steps(300, 560), 1, first);
    expect(finishState({ time: 560, duration: 600, played: playedTotal(second) })).toBe("watched");
  });
  test("bad input is ignored", () => {
    expect(addPlayed(null, 5, 5)).toEqual([]);
    expect(addPlayed([[0, 1]], NaN, 4)).toEqual([[0, 1]]);
    expect(playedTotal("nope")).toBe(0);
  });
});
