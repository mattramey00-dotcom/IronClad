import { describe, it, expect } from "vitest";
import { rollSelected, dateKey, makePlan, agendaFor, blocksFor, exercisesFor, addDays, dayNum, machineFor, workoutOn, runsOn, offDayRunsInWeek, partnerOf, togetherDaysInWeek, togetherOn, PPL_ROTATION } from "./schedule.js";
import { rotatingAccessory, HOME_LIBRARY, LIBRARY } from "../data/program.js";

describe("rollSelected (midnight rollover)", () => {
  it("follows along to the new day when you were on today", () => {
    expect(rollSelected("2026-10-13", "2026-10-13", "2026-10-14")).toBe("2026-10-14");
  });

  it("leaves a past day you browsed to alone", () => {
    expect(rollSelected("2026-10-09", "2026-10-13", "2026-10-14")).toBe("2026-10-09");
  });

  it("does nothing when the date hasn't changed", () => {
    expect(rollSelected("2026-10-13", "2026-10-13", "2026-10-13")).toBe("2026-10-13");
  });

  it("keys dates in local time as YYYY-MM-DD", () => {
    expect(dateKey(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});

describe("rotating accessory", () => {
  const plan = makePlan({ anchor: "2026-11-16", you: "Matt", partner: "Jacque" });

  it("swaps one regular exercise out — the day never gets longer", () => {
    const homeNames = new Set(HOME_LIBRARY.map((e) => e.n));
    let lifting = 0;
    let swapDays = 0;
    for (let i = 0; i < 28; i++) {
      const key = addDays("2026-11-16", i);
      for (const p of plan.people) {
        const ag = agendaFor(plan, p.id, key);
        if (ag.isRest) expect(ag.rotating).toBeNull();
        if (!ag.trains) continue;
        lifting++;
        const rawCount = ag.workout.blocks.reduce((a, b) => a + b.exercises.length, 0);
        const shown = blocksFor(ag).filter((b) => ag.workout.blocks.some((wb) => wb.name === b.name));
        const shownCount = shown.reduce((a, b) => a + b.exercises.length, 0);
        expect(shownCount).toBe(rawCount); // a swap, never an addition
        const swapped = shown.flatMap((b) => b.exercises).filter((e) => e.rotating);
        expect(swapped.length).toBeLessThanOrEqual(1);
        if (swapped.length) {
          swapDays++;
          expect(swapped[0].n).toBe(ag.rotating.n);
          expect(homeNames.has(swapped[0].n)).toBe(true);
        }
        // The finisher is never the swap target.
        const last = shown[shown.length - 1];
        expect(last.exercises.some((e) => e.rotating)).toBe(false);
      }
    }
    expect(lifting).toBeGreaterThan(0);
    // Most lifting days do get their swap — a week with no reasonable match
    // is the exception, not the rule.
    expect(swapDays).toBeGreaterThan(lifting / 2);
  });

  it("never swaps out the day's opening lift (non-circuit workouts)", () => {
    for (let i = 0; i < 56; i++) {
      const key = addDays("2026-11-16", i);
      for (const p of plan.people) {
        const ag = agendaFor(plan, p.id, key);
        if (!ag.trains || ag.workout.blocks[0].circuit) continue;
        const opener = ag.workout.blocks[0].exercises[0].n;
        const names = blocksFor(ag)[0].exercises.map((e) => e.n);
        expect(names[0]).toBe(opener);
      }
    }
  });

  it("never schedules a cable, machine or pull-up-bar move, in any week", () => {
    const banned = new Set(LIBRARY.map((e) => e.n).filter((n) => !HOME_LIBRARY.some((h) => h.n === n)));
    for (let w = -10; w < 60; w++) {
      for (const id of ["push", "pull", "legs", "upper", "lower", "full"]) {
        const pick = rotatingAccessory(id, w);
        expect(pick).not.toBeNull();
        expect(banned.has(pick.n)).toBe(false);
      }
    }
  });

  it("steps to a different move as the weeks pass", () => {
    const picks = new Set();
    for (let w = 0; w < 6; w++) picks.add(rotatingAccessory("push", w).n);
    expect(picks.size).toBeGreaterThan(1);
  });
});

describe("push / pull / legs cycle", () => {
  // A plan anchored before the scheme starts still begins the cycle on
  // Monday 2026-11-30 — the anchor only fixes who lifts on which weekday.
  const plan = makePlan({ anchor: "2026-11-16", you: "Matt", partner: "Jacque" });

  it("deals Push → Pull → Legs, one step per training day, for both people", () => {
    expect(plan.rotation).toEqual(PPL_ROTATION);
    for (const p of plan.people) {
      const seq = [];
      for (let i = 0; i < 28; i++) {
        const w = workoutOn(plan, p, addDays("2026-11-30", i));
        if (w) seq.push(w.id);
      }
      expect(seq.length).toBe(12); // 3 sessions a week × 4 weeks
      seq.forEach((id, i) => expect(id).toBe(PPL_ROTATION[i % 3]));
    }
  });

  it("starts the cycle with Push on Monday Nov 30, 2026", () => {
    const [matt, jacque] = plan.people;
    expect(workoutOn(plan, matt, "2026-11-30")?.id).toBe("push");
    // Jacque's first lifting day of the scheme is Tuesday — also Push.
    expect(workoutOn(plan, jacque, "2026-12-01")?.id).toBe("push");
  });

  it("a plan created after the start begins at its own anchor, with Push", () => {
    const later = makePlan({ anchor: "2027-01-04", you: "Matt", partner: "Jacque" });
    expect(later.cycleStart).toBe("2027-01-04");
    expect(workoutOn(later, later.people[0], "2027-01-04")?.id).toBe("push");
  });

  it("keeps the same exercises — the row is a Pull exercise", () => {
    const pull = workoutOn(plan, plan.people[0], "2026-12-02");
    expect(pull.id).toBe("pull");
    const names = pull.blocks.flatMap((b) => b.exercises.map((e) => e.n));
    expect(names).toContain("Barbell Bent-Over Row");
    expect(names).toContain("One-Arm Dumbbell Row");
  });
});

describe("off-day running — every off day but the one before Legs", () => {
  const plan = makePlan({ anchor: "2026-11-30", you: "Matt", partner: "Jacque" });

  it("runs on every off day except the single one before the Legs session", () => {
    for (const p of plan.people) {
      for (let w = 0; w < 8; w++) {
        const runs = offDayRunsInWeek(plan, p, w);
        expect(runs.length, `week ${w}`).toBe(2); // 3 off days − the pre-Legs one
        // Every non-run off day is followed by this person's Legs session,
        // and no run day is.
        const weekStart = addDays("2026-11-30", w * 7);
        for (let i = 0; i < 6; i++) {
          const k = addDays(weekStart, i);
          if (workoutOn(plan, p, k)) continue;
          let next = null;
          for (let j = 1; j <= 7 && !next; j++) {
            const nk = addDays(k, j);
            if (workoutOn(plan, p, nk)) next = workoutOn(plan, p, nk);
          }
          expect(runsOn(plan, p, k), k).toBe(next?.id !== "legs");
        }
      }
    }
  });

  it("turns off entirely when the plan says no off-day runs", () => {
    const none = makePlan({ anchor: "2026-11-30", you: "Matt", partner: "Jacque", offDayRuns: 0 });
    for (let i = 0; i < 14; i++) {
      const key = addDays("2026-11-30", i);
      for (const p of none.people) expect(runsOn(none, p, key)).toBe(false);
    }
  });
});

describe("solo-day machines — the mobility floor rule", () => {
  const plan = makePlan({ anchor: "2026-11-16", you: "Matt", partner: "Jacque" });
  const isSoloDay = (p, key) => {
    const other = partnerOf(plan, p.id);
    const mine = !!workoutOn(plan, p, key) || runsOn(plan, p, key);
    const theirs = !!workoutOn(plan, other, key) || runsOn(plan, other, key);
    return mine && !theirs;
  };

  // Matt, 2026-12-04: a partner who needs no machine on a Mon–Sat is on
  // a mobility day, and that session's iFit trainer option needs the
  // floor space in front of the rack. The unfolded rower takes that
  // whole space, so on a solo day the active partner stays on the
  // treadmill and the rower stays folded.
  it("keeps the rower folded while the partner is on a mobility day", () => {
    let solo = 0;
    for (const p of plan.people) {
      for (let i = 0; i < 56; i++) {
        const key = addDays("2026-11-16", i);
        if (!isSoloDay(p, key)) continue;
        solo++;
        expect(machineFor(plan, p, key), `${p.name} ${key}`).toBe("treadmill");
      }
    }
    expect(solo).toBeGreaterThan(3);
  });

  it("never assigns the rower while the partner is lifting (floor rule)", () => {
    for (let i = 0; i < 56; i++) {
      const key = addDays("2026-11-16", i);
      for (const p of plan.people) {
        if (machineFor(plan, p, key) !== "rower") continue;
        const other = partnerOf(plan, p.id);
        expect(workoutOn(plan, other, key)).toBeNull();
      }
    }
  });
});

describe("machine avoidance — Jacque never gets the bike", () => {
  const base = makePlan({ anchor: "2026-11-30", you: "Matt", partner: "Jacque" });
  const plan = {
    ...base,
    people: base.people.map((p) => (p.name === "Jacque" ? { ...p, avoid: ["bike"] } : p)),
  };
  const jacque = plan.people.find((p) => p.name === "Jacque");
  const matt = plan.people.find((p) => p.name === "Matt");

  it("never deals Jacque the bike across eight weeks", () => {
    for (let i = 0; i < 56; i++) {
      const key = addDays("2026-11-30", i);
      expect(machineFor(plan, jacque, key), key).not.toBe("bike");
    }
  });

  it("never puts both people on the same machine on a shared day", () => {
    for (let i = 0; i < 56; i++) {
      const key = addDays("2026-11-30", i);
      const a = machineFor(plan, matt, key);
      const b = machineFor(plan, jacque, key);
      if (a && b) expect(a, key).not.toBe(b);
    }
  });

  it("still deals Matt the bike — the rule is hers, not the bike's", () => {
    let bikeDays = 0;
    for (let i = 0; i < 56; i++) {
      const key = addDays("2026-11-30", i);
      if (machineFor(plan, matt, key) === "bike") bikeDays++;
    }
    expect(bikeDays).toBeGreaterThan(0);
  });

  it("keeps the floor rule: nobody rows while the partner is lifting", () => {
    for (let i = 0; i < 56; i++) {
      const key = addDays("2026-11-30", i);
      for (const p of plan.people) {
        if (machineFor(plan, p, key) !== "rower") continue;
        const other = partnerOf(plan, p.id);
        expect(workoutOn(plan, other, key), key).toBeNull();
      }
    }
  });
});

describe("pull day curl placement", () => {
  const plan = makePlan({ anchor: "2026-11-30", you: "Matt", partner: "Jacque" });

  it("never shows two curl movements in a row on a Pull day", () => {
    // Matt, 2026-11-29: Pull ended hammer curl + barbell curl back to back,
    // and most weeks the rotating accessory swapped in a third curl look.
    for (const p of plan.people) {
      let pullDays = 0;
      for (let i = 0; i < 84; i++) {
        const key = addDays("2026-11-30", i);
        const ag = agendaFor(plan, p.id, key);
        if (!ag.trains || ag.workout.id !== "pull") continue;
        pullDays++;
        const kinds = blocksFor(ag).flatMap((b) => b.exercises.map((e) => e.d));
        // The day keeps both its curls (volume unchanged)…
        expect(kinds.filter((d) => d === "curl").length, key).toBe(2);
        // …but they are never adjacent.
        for (let j = 1; j < kinds.length; j++) {
          expect(kinds[j] === "curl" && kinds[j - 1] === "curl", `${key} slot ${j}`).toBe(false);
        }
      }
      expect(pullDays).toBeGreaterThan(8);
    }
  });
});

describe("the longer-row swap offer", () => {
  const plan = makePlan({ anchor: "2026-11-30", you: "Matt", partner: "Jacque" });

  it("rides along on the Together block exactly when the day is a rowing day", () => {
    // Matt, 2026-11-29: when the row and the ab work land on the same day,
    // offer a longer row in place of the ab work — a suggestion, not a swap
    // the schedule makes on its own.
    let offers = 0;
    let togetherDays = 0;
    for (const p of plan.people) {
      for (let i = 0; i < 56; i++) {
        const key = addDays("2026-11-30", i);
        const ag = agendaFor(plan, p.id, key);
        const block = blocksFor(ag).find((b) => b.isTogether);
        if (!block) continue;
        togetherDays++;
        expect(!!block.rowSwap, `${p.name} ${key}`).toBe(ag.machine === "rower");
        if (block.rowSwap) {
          offers++;
          expect(block.rowSwap.n).toBe("Longer row");
          expect(block.rowSwap.timer).toBe(900);
        }
      }
    }
    expect(togetherDays).toBeGreaterThan(10);
    // Since the ab-spacing rule (Matt, 2026-12-03), Together days always
    // fall on days when the partner is out running — the one partner
    // setup that used to put a lifter on the rower (a Together day
    // against the partner's machine-free mobility day) is always the
    // day before a Legs session, which the spacing rule now keeps
    // clear. So the floor rule keeps the rower folded on Together days
    // and the offer no longer arises in this plan's window; the
    // invariant above is what this test guards now. The offer is still
    // wired in blocksFor for any day it does occur, and Jacque's
    // separate Legs-day row choice is unaffected.
    expect(offers).toBe(0);
  });
});

describe("Jacque's extras — no mobility, sprints, push abs, leg-day row choice", () => {
  // Matt, 2026-11-30: Jacque has no mobility or stretching days (all her
  // off days are runs), her run days carry eight rounds of sprints, her
  // Push days carry abs, and her Legs day offers the rowing-or-abs choice.
  // The app stamps these flags onto her plan entry; Matt's plan entry
  // carries none of them.
  const base = makePlan({ anchor: "2026-11-30", you: "Matt", partner: "Jacque" });
  const plan = {
    ...base,
    people: base.people.map((p) =>
      p.name === "Jacque"
        ? { ...p, avoid: ["bike"], noMobility: true, sprintRuns: true, pushAbs: true, legRowChoice: true }
        : p
    ),
  };
  const jacque = plan.people.find((p) => p.name === "Jacque");
  const matt = plan.people.find((p) => p.name === "Matt");

  it("runs Jacque on all three off days, including the day before her Legs", () => {
    expect(offDayRunsInWeek(plan, jacque, 0)).toHaveLength(3);
    for (const key of ["2026-11-30", "2026-12-02", "2026-12-04"]) {
      expect(runsOn(plan, jacque, key), key).toBe(true);
    }
    const fri = agendaFor(plan, jacque.id, "2026-12-04"); // her pre-Legs day
    expect(fri.recovery).toBeNull();
    expect(fri.run).not.toBeNull();
  });

  it("never deals Jacque a mobility day across eight weeks, while Matt keeps his", () => {
    let mattMobility = 0;
    for (let i = 0; i < 56; i++) {
      const key = addDays("2026-11-30", i);
      expect(agendaFor(plan, jacque.id, key).recovery, `Jacque ${key}`).toBeNull();
      if (agendaFor(plan, matt.id, key).recovery) mattMobility++;
    }
    expect(mattMobility).toBeGreaterThan(0);
    expect(offDayRunsInWeek(plan, matt, 0)).toHaveLength(2);
    expect(agendaFor(plan, matt.id, "2026-12-03").recovery).not.toBeNull(); // Matt's pre-Legs Thursday
  });

  it("puts eight rounds of sprints on Jacque's run days, and none on Matt's", () => {
    const ag = agendaFor(plan, jacque.id, "2026-11-30");
    expect(ag.sprints).not.toBeNull();
    expect(ag.sprints.circuit.rounds).toBe(8);
    const blocks = blocksFor(ag);
    expect(blocks.some((b) => b.name === "Sprints — 8 rounds")).toBe(true);
    expect(exercisesFor(ag).some((e) => e.n === "Sprint" && e.block === "Sprints — 8 rounds")).toBe(true);

    const mattRun = agendaFor(plan, matt.id, "2026-12-01");
    expect(mattRun.run).not.toBeNull();
    expect(mattRun.sprints).toBeNull();
    expect(blocksFor(mattRun).some((b) => b.name === "Sprints — 8 rounds")).toBe(false);
  });

  it("adds abs to Jacque's Push days, never doubling the Together block", () => {
    // Dec 7, not Dec 1: under the ab-spacing rule (Matt, 2026-12-03)
    // Dec 1 is a Together day — her Push abs yield to it — while Dec 7
    // is a Push day with no Together day on it or next to it.
    const push = agendaFor(plan, jacque.id, "2026-12-07");
    expect(push.workout.id).toBe("push");
    expect(push.abs).not.toBeNull();
    expect(blocksFor(push).some((b) => b.name === "Abs")).toBe(true);
    expect(exercisesFor(push).some((e) => e.n === "Plank" && e.block === "Abs")).toBe(true);

    expect(agendaFor(plan, matt.id, "2026-11-30").abs).toBeNull(); // Matt's Push day: no abs block

    let doubled = 0;
    let pushWithAbs = 0;
    for (let i = 0; i < 56; i++) {
      const key = addDays("2026-11-30", i);
      const ag = agendaFor(plan, jacque.id, key);
      if (ag.together && ag.abs) doubled++;
      if (ag.workout?.id === "push" && ag.abs) pushWithAbs++;
    }
    expect(doubled).toBe(0);
    expect(pushWithAbs).toBeGreaterThan(0);
  });

  it("offers the rowing-or-abs choice on Jacque's Legs day Core block, and never on Matt's", () => {
    const legs = agendaFor(plan, jacque.id, "2026-12-05");
    expect(legs.workout.id).toBe("legs");
    const core = blocksFor(legs).find((b) => b.name === "Core");
    expect(core.rowSwap).toBeDefined();
    expect(core.rowSwap.n).toBe("Longer row");
    expect(core.rowSwap.timer).toBe(900);

    const mattLegs = agendaFor(plan, matt.id, "2026-12-04");
    expect(mattLegs.workout.id).toBe("legs");
    expect(blocksFor(mattLegs).find((b) => b.name === "Core").rowSwap).toBeUndefined();
  });

  it("keeps Jacque off the rower on Matt's mobility days, so his iFit space stays clear", () => {
    // Matt, 2026-12-04: on his mobility days he may take the iFit
    // trainer session, which needs the floor in front of the rack.
    // Jacque is never dealt the rower on those days — and on her Legs
    // days that coincide with one, the rowing-or-abs choice is not
    // offered either, since taking it would unfold the rower into
    // that same space.
    let mobilityDays = 0;
    let legsClashes = 0;
    for (let i = 0; i < 84; i++) {
      const key = addDays("2026-11-30", i);
      const mattAg = agendaFor(plan, matt.id, key);
      if (!mattAg.recovery) continue;
      mobilityDays++;
      const jacqueAg = agendaFor(plan, jacque.id, key);
      expect(jacqueAg.machine, key).not.toBe("rower");
      expect(mattAg.partner.machine, key).not.toBe("rower");
      if (jacqueAg.workout?.id === "legs") {
        legsClashes++;
        expect(blocksFor(jacqueAg).find((b) => b.name === "Core").rowSwap, key).toBeUndefined();
      }
    }
    expect(mobilityDays).toBeGreaterThan(8);
    expect(legsClashes).toBeGreaterThan(0); // the clash this rule exists for really occurs

    // The concrete case: Friday Dec 11, 2026 — Jacque's Legs day lands
    // on Matt's mobility day. She keeps the treadmill, not the rower,
    // and gets no row choice; her Dec 5 Legs day keeps its choice, as
    // the test above shows.
    const clash = agendaFor(plan, jacque.id, "2026-12-11");
    expect(clash.workout.id).toBe("legs");
    expect(agendaFor(plan, matt.id, "2026-12-11").recovery).not.toBeNull();
    expect(clash.machine).toBe("treadmill");
  });
});

describe("ab spacing — no ab work on consecutive days (Matt, 2026-12-03)", () => {
  // Matt's rule: abs must not repeat every day, counting ALL sources
  // together, household-wide — the Together core block, each person's
  // Legs-day Core block, and Jacque's Push-day Abs block. Before this,
  // the sources stacked into five ab days a week, Together included on
  // back-to-back days. Now the Together picker and Jacque's Push abs
  // both yield to keep the movable sources apart.
  const base = makePlan({ anchor: "2026-11-30", you: "Matt", partner: "Jacque" });
  const plan = {
    ...base,
    people: base.people.map((p) =>
      p.name === "Jacque"
        ? { ...p, avoid: ["bike"], noMobility: true, sprintRuns: true, pushAbs: true, legRowChoice: true }
        : p
    ),
  };
  const jacque = plan.people.find((p) => p.name === "Jacque");

  // Every ab source the household carries on a date, by kind.
  const absKinds = (key) => {
    const kinds = new Set();
    for (const p of plan.people) {
      const ag = agendaFor(plan, p.id, key);
      if (ag.together) kinds.add("together");
      if (ag.workout?.hasCore) kinds.add("legs");
      if (ag.abs) kinds.add("pushabs");
    }
    return kinds;
  };

  it("keeps Together days clear of every fixed ab day and of each other, and Together still lands every week", () => {
    for (let w = 0; w < 12; w++) {
      const days = togetherDaysInWeek(plan, w);
      expect(days.length, `week ${w}`).toBeGreaterThanOrEqual(1);
      for (const k of days) {
        // Never two Together days back to back.
        for (const other of days) {
          if (other !== k) expect(Math.abs(dayNum(k) - dayNum(other)), `${k} vs ${other}`).toBeGreaterThan(1);
        }
        // Never on or next to either person's Legs day.
        for (const nk of [addDays(k, -1), k, addDays(k, 1)]) {
          for (const p of plan.people) {
            expect(workoutOn(plan, p, nk)?.hasCore ?? false, `${p.name} Legs core on ${nk}, Together ${k}`).toBe(false);
          }
        }
        // Never next to Jacque's Push-abs day (landing ON it is the
        // picker's last resort — her solo abs yield that day instead).
        for (const nk of [addDays(k, -1), addDays(k, 1)]) {
          const jw = workoutOn(plan, jacque, nk);
          expect(!!jw && jw.id === "push" && !!jacque.pushAbs, `Jacque Push abs on ${nk}, Together ${k}`).toBe(false);
        }
      }
    }
  });

  it("never lets a movable ab block (Together or Push abs) touch another ab day — 12-week simulation", () => {
    // The one consecutive pair the calendar may still contain is the
    // two Legs days themselves: the A/B schedules put one person's
    // Legs on Friday and the other's on Saturday every week, and a
    // Legs session's Core block is part of the session, so that pair
    // is structural. Everything the scheduler can move — Together and
    // the Push abs — stays clear of it and of every other ab day.
    for (let i = 0; i < 84; i++) {
      const key = addDays("2026-11-30", i);
      const kinds = absKinds(key);
      if (!kinds.size) continue;
      const next = absKinds(addDays(key, 1));
      if (!next.size) continue;
      expect([...kinds], `${key} -> ${addDays(key, 1)}`).toEqual(["legs"]);
      expect([...next], `${key} -> ${addDays(key, 1)}`).toEqual(["legs"]);
    }
  });

  it("spaces Jacque's Push abs away from Together days and her own Legs day", () => {
    let pushAbsDays = 0;
    for (let i = 0; i < 84; i++) {
      const key = addDays("2026-11-30", i);
      if (!agendaFor(plan, jacque.id, key).abs) continue;
      pushAbsDays++;
      for (const nk of [addDays(key, -1), addDays(key, 1)]) {
        expect(togetherOn(plan, nk), `Together on ${nk}, Push abs ${key}`).toBe(false);
        expect(workoutOn(plan, jacque, nk)?.id, `Jacque Legs on ${nk}, Push abs ${key}`).not.toBe("legs");
      }
    }
    expect(pushAbsDays).toBeGreaterThan(0); // the block still appears
  });
});

describe("finisher rotation (Matt, 2026-12-03)", () => {
  const plan = makePlan({ anchor: "2026-11-30", you: "Matt", partner: "Jacque" });

  it("shows the week's rotated finisher on lifting days — always 5 minutes, and Push meets all three styles in three weeks", () => {
    const pushStyles = new Set();
    for (let i = 0; i < 21; i++) {
      const key = addDays("2026-11-30", i);
      const ag = agendaFor(plan, plan.people[0].id, key);
      if (!ag.trains) continue;
      const fin = blocksFor(ag).find((b) => b.name === "Finisher").exercises[0];
      expect(fin.timer, `${key} ${ag.workout.id}`).toBe(300);
      if (ag.workout.id === "push") pushStyles.add(fin.n);
    }
    expect(pushStyles.size).toBe(3);
  });
});
