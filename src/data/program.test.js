import { describe, it, expect } from "vitest";
import { prescription, forMachine, forTravel, rowerSwap, finisherFor, FINISHER_INTERVALS, FINISHER_CLIMB, WORKOUTS, TOGETHER, MOBILITY, OFF_DAY_CARDIO } from "./program.js";

describe("prescription", () => {
  it("rests by intensity: heavy 2:30, moderate 1:30, light 1:00", () => {
    expect(prescription("5 × 5").restSecs).toBe(150);
    expect(prescription("4 × 6–8").restSecs).toBe(150);
    expect(prescription("3 × 8–12").restSecs).toBe(90);
    expect(prescription("3 × 12–15").restSecs).toBe(60);
  });
  it("reads AMRAP as sets with no rep target", () => {
    expect(prescription("3 × AMRAP")).toEqual({ sets: 3, lowReps: null, restSecs: 90 });
  });
  it("returns null for cardio and bare-rep schemes", () => {
    expect(prescription("10 minutes")).toBeNull();
    expect(prescription("12 reps")).toBeNull();
  });
});

describe("forMachine", () => {
  it("keeps every lifting-day finisher at 5 minutes on every machine", () => {
    // Matt, 2026-11-29: no long steady finishers (the old 12-minute bike
    // ride) — lifting days have to fit inside 45–60 minutes.
    for (const id of ["push", "pull", "legs"]) {
      const w = WORKOUTS.find((x) => x.id === id);
      const fin = w.blocks.find((b) => b.name === "Finisher").exercises[0];
      for (const m of ["treadmill", "bike", "rower"]) expect(forMachine(fin, m).timer, `${id}/${m}`).toBe(300);
    }
  });
  it("resolves the water rower the same way", () => {
    const push = WORKOUTS.find((w) => w.id === "push");
    const walk = push.blocks.find((b) => b.name === "Finisher").exercises[0];
    const row = forMachine(walk, "rower");
    expect(row.n).toBe("Steady row");
    expect(row.timer).toBe(300);
  });
});

describe("finisher rotation (Matt, 2026-12-03)", () => {
  it("keeps every rotated finisher at 5 minutes on every machine", () => {
    for (const id of ["push", "pull", "legs"]) {
      const w = WORKOUTS.find((x) => x.id === id);
      for (let week = 0; week < 6; week++) {
        const fin = finisherFor(w, week);
        for (const m of ["treadmill", "bike", "rower"]) {
          expect(forMachine(fin, m).timer, `${id} week ${week} ${m}`).toBe(300);
        }
      }
    }
  });

  it("rotates through all three styles across three weeks, and the three sessions differ within a week", () => {
    for (const id of ["push", "pull", "legs"]) {
      const w = WORKOUTS.find((x) => x.id === id);
      const names = new Set([0, 1, 2].map((week) => finisherFor(w, week).n));
      expect(names.size, id).toBe(3);
    }
    for (let week = 0; week < 3; week++) {
      const names = ["push", "pull", "legs"].map((id) => finisherFor(WORKOUTS.find((x) => x.id === id), week).n);
      expect(new Set(names).size, `week ${week}`).toBe(3);
    }
  });

  it("is deterministic, including for negative week indexes", () => {
    const push = WORKOUTS.find((x) => x.id === "push");
    expect(finisherFor(push, -1)).toBe(finisherFor(push, -1));
    expect(finisherFor(push, -1).timer).toBe(300);
  });

  it("leaves workouts without a Finisher block alone", () => {
    const upper = WORKOUTS.find((x) => x.id === "upper");
    expect(finisherFor(upper, 0)).toBeNull();
  });
});

describe("rowerSwap", () => {
  it("offers the off-day row for the off-day run and ride", () => {
    expect(rowerSwap(OFF_DAY_CARDIO.treadmill).n).toBe("Easy row");
    expect(rowerSwap(OFF_DAY_CARDIO.bike).n).toBe("Easy row");
  });
  it("is null on the rower itself and on non-cardio", () => {
    expect(rowerSwap(OFF_DAY_CARDIO.rower)).toBeNull();
    expect(rowerSwap({ n: "Plank", s: "3 × 45–60 sec", d: "core" })).toBeNull();
  });
});

// The bug class that started this: an exercise whose scheme the set tracker
// can't read, and that has no timer either, opens with no set circles and no
// rest clock. Every exercise outside a circuit (circuits track rounds instead)
// must give the screen one or the other — on the treadmill or the bike, and in
// travel mode.
describe("every exercise has a tracker", () => {
  const blocks = [
    ...WORKOUTS.flatMap((w) => w.blocks),
    TOGETHER,
    MOBILITY,
    // The rotated finisher styles reach the screen through displayBlocks
    // rather than a workout's own blocks — they owe the tracker the same.
    { name: "Finisher (intervals)", exercises: [FINISHER_INTERVALS] },
    { name: "Finisher (climb)", exercises: [FINISHER_CLIMB] },
  ];
  const loose = [
    ...blocks.filter((b) => !b.circuit).flatMap((b) => b.exercises.map((ex) => ({ ex, block: b.name }))),
    ...Object.values(OFF_DAY_CARDIO).map((ex) => ({ ex, block: "off-day cardio" })),
  ];
  const variants = ({ ex }) => [ex, forMachine(ex, "bike"), forMachine(ex, "rower"), forTravel(ex, true), forTravel(forMachine(ex, "bike"), true), forTravel(forMachine(ex, "rower"), true)];

  it("parses into sets or carries a timer", () => {
    expect(loose.length).toBeGreaterThan(30); // guard: the check really covers the program
    const missing = loose.flatMap((item) =>
      variants(item).filter((v) => !prescription(v.s) && !v.timer).map((v) => `${item.block}: ${v.n} "${v.s}"`),
    );
    expect(missing).toEqual([]);
  });

  it("gives every timed cardio station in an auto-chained circuit a timer", () => {
    const auto = WORKOUTS.flatMap((w) => w.blocks).filter((b) => b.circuit?.auto);
    for (const b of auto) for (const ex of b.exercises) for (const v of [ex, forMachine(ex, "bike"), forMachine(ex, "rower")]) expect(v.timer, `${b.name}: ${v.n}`).toBeGreaterThan(0);
  });
});

describe("mobility day shape (Matt, 2026-11-29)", () => {
  it("opens with the iFit trainer option and closes with the walk", () => {
    const names = MOBILITY.exercises.map((e) => e.n);
    expect(names[0]).toMatch(/iFit/);
    expect(names[names.length - 1]).toBe("Light walk");
  });
});
