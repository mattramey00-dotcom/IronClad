// ============================================================
//  IRONCLAD — Progressive Workout PWA
//  Two people, one garage gym, one treadmill.
//
//  The program is no longer keyed to weekdays. Each person cycles the same six
//  workouts one per training day, so splitting the calendar between two people
//  no longer amputates the program (Mon/Wed/Fri used to mean two leg days and
//  no pull day, forever). See lib/schedule.js for how the calendar is derived.
// ============================================================

import React, { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from "react";
import {
  ACCENT, DEMOS, EX_VIDEO, TOGETHER, forMachine, forTravel, forSub, musclesFor, MUSCLE_LABELS,
} from "./data/program.js";
import {
  agendaFor, weekAgenda, blocksFor, exercisesFor, dateKey, rollSelected, mondayOf,
  personById, partnerOf, WORKOUT_SHORTS, PPL_ROTATION, PPL_START,
} from "./lib/schedule.js";
import {
  loadPlan, savePlan, loadMe, saveMe, loadProgress, saveProgress,
  loadLogs, saveLogs, migrateLegacy, encodePlan, resetEverything,
  loadMeals, saveMeals, loadWeights, saveWeights, loadTargets, saveTargets,
  loadFavMeals, saveFavMeals, loadPhotos, savePhotos, loadSubs, saveSubs, loadExtras, saveExtras,
  loadRowSwaps, saveRowSwaps,
  loadWater, saveWater, loadSupps, saveSupps, loadSuppLog, saveSuppLog,
  loadApiKey, saveApiKey, loadModel, saveModel, loadTravel, saveTravel,
  loadWxKey, saveWxKey,
  loadLastBackup, saveLastBackup, loadBackupNudge, saveBackupNudge,
  loadTheme, saveTheme, loadWeeklySeen, saveWeeklySeen, loadWeighNudge, saveWeighNudge,
  loadPhotoNudge, savePhotoNudge,
  loadProteinAlerts, saveProteinAlerts, loadProteinNotified, saveProteinNotified,
  loadMealPlan, saveMealPlan, loadTuneTraining, saveTuneTraining,
  loadRestPrefs, saveRestPrefs,
} from "./lib/storage.js";
import { downloadBackup, backupReminderDue, monthKeyOf } from "./lib/backup.js";
import { estimateTDEE, resolveTargets, weightTrend, bestE1RM, e1rm, shiftKey, daysBetween, mealTotals, weeklySummary, waterTargetOz, coachContext, proteinCadence, DEFAULT_TARGETS, KCAL_PER_LB } from "./lib/nutrition.js";
import { MODELS, resolveModel } from "./lib/claude.js";
import { S } from "./styles.js";
import Demo from "./components/Demo.jsx";
import { VideoModal } from "./components/Modals.jsx";
import ExerciseModal from "./components/ExerciseModal.jsx";
import CircuitBlock from "./components/CircuitBlock.jsx";
import IntervalTimer from "./components/IntervalTimer.jsx";
import ExerciseGif, { preloadGifs, allGifIds } from "./components/ExerciseGif.jsx";
import Hint from "./components/Hint.jsx";
import PhotosModal from "./components/PhotosModal.jsx";
import { putPhoto, deletePhoto, compressToBlob } from "./lib/photos.js";
import Setup from "./components/Setup.jsx";
import FuelCard from "./components/FuelCard.jsx";
import TabBar from "./components/TabBar.jsx";
import RestTimer from "./components/RestTimer.jsx";
import MuscleTargetModal from "./components/MuscleTargetModal.jsx";
import WeeklySummaryModal from "./components/WeeklySummaryModal.jsx";
import CopyMealsModal from "./components/CopyMealsModal.jsx";
import MealPlanCard from "./components/MealPlanCard.jsx";
import MealPlanModal from "./components/MealPlanModal.jsx";
import UpdateBanner from "./components/UpdateBanner.jsx";
import { plannedToLogged } from "./lib/mealplan.js";
import { adaptExercise, goalTuneNote } from "./lib/training.js";
import { buildLabel } from "./lib/version.js";
import Confetti from "./components/Confetti.jsx";
import FireBorder from "./components/FireBorder.jsx";
import Icon from "./components/Icon.jsx";

// Lazy-loaded because they're the only two screens that pull in Recharts (~150
// KB). Splitting them out keeps that weight off the first paint — you only pay
// for the charts when you open Insights or an exercise's history.
const InsightsView = lazy(() => import("./components/InsightsView.jsx"));
const HistoryModal = lazy(() => import("./components/HistoryModal.jsx"));
// The coach is reachable from every tab via a floating button, but its code (and
// the Anthropic SDK it pulls) only loads when you actually open it.
const CoachModal = lazy(() => import("./components/CoachModal.jsx"));

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MACHINE_ICON = { treadmill: "run", bike: "bike", rower: "rower" };
const MACHINE_NAME = { treadmill: "Treadmill", bike: "Bike", rower: "Water Rower" };
// The verb for a cardio session on each machine: a run, a ride, a row.
const RUN_WORD = { treadmill: "run", bike: "ride", rower: "row" };

export default function App() {
  const [plan, setPlan] = useState(() => loadPlan());
  const [me, setMe] = useState(() => loadMe());
  const [selected, setSelected] = useState(() => dateKey(new Date()));
  const [progress, setProgress] = useState({});
  const [logs, setLogs] = useState({});
  const [meals, setMeals] = useState({});
  const [favMeals, setFavMeals] = useState([]);
  const [subs, setSubs] = useState({});
  const [extras, setExtras] = useState({});
  const [rowSwaps, setRowSwaps] = useState({});
  const [water, setWater] = useState({});
  const [supps, setSupps] = useState([]);
  const [suppLog, setSuppLog] = useState({});
  const [photos, setPhotos] = useState([]);
  const [showPhotos, setShowPhotos] = useState(false);
  const [weights, setWeights] = useState({});
  const [targets, setTargets] = useState(DEFAULT_TARGETS);
  const [mealPlan, setMealPlan] = useState(null);
  const [apiKey, setApiKey] = useState(() => loadApiKey());
  const [model, setModel] = useState(() => resolveModel(loadModel()));
  const [wxKey, setWxKey] = useState(() => loadWxKey());
  const [travel, setTravel] = useState(() => loadTravel());
  const [theme, setTheme] = useState(() => loadTheme());

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    saveTheme(next);
    setTheme(next);
  };

  // Ask the browser to keep our storage — the cached exercise gifs are paid for
  // out of a lifetime quota, so an eviction literally costs requests.
  useEffect(() => {
    navigator.storage?.persist?.().catch(() => {});
  }, []);

  // The rotation is Push → Pull → Legs (Matt's call, 2026-11-29), starting
  // Monday 2026-11-30. It was set once at plan creation and frozen in
  // storage, so a stored plan still holds the old six-workout deal. The
  // cycle is a fixed constant, so rewriting it here is deterministic and
  // BOTH phones arrive at the identical plan — no sync needed. Rotation was
  // never user-editable, so there's nothing personal to preserve. The
  // anchor is untouched: who lifts on which weekday doesn't change, only
  // which session each lifting day deals.
  useEffect(() => {
    if (!plan?.rotation?.length) return;
    const cycleStart = plan.anchor < PPL_START ? PPL_START : plan.anchor;
    if (plan.rotation.join() === PPL_ROTATION.join() && plan.cycleStart === cycleStart) return;
    const next = { ...plan, rotation: [...PPL_ROTATION], cycleStart };
    savePlan(next);
    setPlan(next);
  }, [plan]);

  // Jacque's standing tweaks, stamped onto her plan entry (Matt's calls,
  // 2026-11-29 and 2026-11-30): she doesn't use the bike (`avoid` —
  // machineFor never deals a machine listed there), she has no mobility
  // or stretching days (noMobility — all her off days are runs), her run
  // days carry sprints (sprintRuns), her Push days carry abs (pushAbs),
  // and her Legs day offers the rowing-or-abs choice (legRowChoice).
  // Stored plans predate the fields, so stamp them here, keyed on her
  // name — the shared plan carries the same names on both phones, so
  // both rewrite identically, no sync.
  useEffect(() => {
    if (!plan?.people) return;
    const idx = plan.people.findIndex((p) => p.name?.trim().toLowerCase() === "jacque");
    if (idx < 0) return;
    const p = plan.people[idx];
    if (p.avoid?.includes("bike") && p.noMobility && p.sprintRuns && p.pushAbs && p.legRowChoice) return;
    const people = plan.people.map((person, i) =>
      i === idx
        ? {
            ...person,
            avoid: [...new Set([...(person.avoid || []), "bike"])],
            noMobility: true,
            sprintRuns: true,
            pushAbs: true,
            legRowChoice: true,
          }
        : person
    );
    const next = { ...plan, people };
    savePlan(next);
    setPlan(next);
  }, [plan]);
  const [openLog, setOpenLog] = useState(null);
  const [video, setVideo] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [now, setNow] = useState(new Date());

  // live clock for the midnight countdown
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Roll the viewed day forward at midnight. A home-screen app is usually
  // resumed, not reloaded, so without this it would still be showing yesterday
  // the next morning — logging sets to the wrong date and skipping the rest
  // timer (which only auto-starts for sets logged on today). Only follows along
  // when you were on "today"; a past day you deliberately browsed to stays put.
  const todayKey = dateKey(now);
  const prevTodayRef = useRef(todayKey);
  useEffect(() => {
    const prev = prevTodayRef.current;
    prevTodayRef.current = todayKey;
    if (prev !== todayKey) setSelected((sel) => rollSelected(sel, prev, todayKey));
  }, [todayKey]);

  // load this profile's data whenever the signed-in person changes
  useEffect(() => {
    if (!me) return;
    migrateLegacy(me); // pull the old single-user logs into this profile, once
    setProgress(loadProgress(me));
    setLogs(loadLogs(me));
    setMeals(loadMeals(me));
    setFavMeals(loadFavMeals(me));
    setSubs(loadSubs(me));
    setExtras(loadExtras(me));
    setRowSwaps(loadRowSwaps(me));
    setWater(loadWater(me));
    setSupps(loadSupps(me));
    setSuppLog(loadSuppLog(me));
    setPhotos(loadPhotos(me));
    setWeights(loadWeights(me));
    setTargets(loadTargets(me) || DEFAULT_TARGETS);
    setMealPlan(loadMealPlan(me));
  }, [me]);

  const finishSetup = (newPlan, personId, baseline = null) => {
    savePlan(newPlan);
    saveMe(personId);
    // Seed the baseline collected at setup so Insights works from day one: the
    // bio (for the day-1 calorie estimate) and a first weigh-in (the start of
    // the trend). Written to storage before setMe so the profile-load effect
    // picks them straight up. All fields optional.
    if (baseline) {
      if (baseline.goal || baseline.sex || baseline.heightIn || baseline.age) {
        saveTargets(personId, {
          ...DEFAULT_TARGETS,
          goal: baseline.goal || DEFAULT_TARGETS.goal,
          sex: baseline.sex || null,
          heightIn: baseline.heightIn || null,
          age: baseline.age || null,
        });
      }
      if (baseline.weightLb > 0) {
        saveWeights(personId, { [dateKey(new Date())]: baseline.weightLb });
      }
    }
    setPlan(newPlan);
    setMe(personId);
  };

  if (!plan || !me) return <><UpdateBanner /><Shell><Setup onReady={finishSetup} /></Shell></>;

  return (
    <>
    <UpdateBanner />
    <Trainer
      plan={plan}
      me={me}
      selected={selected}
      setSelected={setSelected}
      progress={progress}
      setProgress={setProgress}
      logs={logs}
      setLogs={setLogs}
      meals={meals}
      setMeals={setMeals}
      favMeals={favMeals}
      setFavMeals={setFavMeals}
      subs={subs}
      setSubs={setSubs}
      extras={extras}
      setExtras={setExtras}
      rowSwaps={rowSwaps}
      setRowSwaps={setRowSwaps}
      water={water}
      setWater={setWater}
      supps={supps}
      setSupps={setSupps}
      suppLog={suppLog}
      setSuppLog={setSuppLog}
      photos={photos}
      setPhotos={setPhotos}
      showPhotos={showPhotos}
      setShowPhotos={setShowPhotos}
      weights={weights}
      setWeights={setWeights}
      targets={targets}
      setTargets={setTargets}
      mealPlan={mealPlan}
      setMealPlan={setMealPlan}
      apiKey={apiKey}
      model={model}
      onSetApiKey={(k) => { saveApiKey(k); setApiKey(k); }}
      onSetModel={(m) => { saveModel(m); setModel(m); }}
      wxKey={wxKey}
      onSetWxKey={(k) => { saveWxKey(k); setWxKey(k); }}
      travel={travel}
      onSetTravel={(v) => { saveTravel(v); setTravel(v); }}
      openLog={openLog}
      setOpenLog={setOpenLog}
      video={video}
      setVideo={setVideo}
      showHistory={showHistory}
      setShowHistory={setShowHistory}
      showSettings={showSettings}
      setShowSettings={setShowSettings}
      now={now}
      theme={theme}
      onToggleTheme={toggleTheme}
      onSwitchPerson={(id) => { saveMe(id); setMe(id); }}
    />
    </>
  );
}

// The page chrome — fonts, keyframes, background. Shared by setup and the app.
function Shell({ children }) {
  return (
    <div style={S.app}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
        /* native form controls don't inherit font-family — force Inter everywhere */
        button,input,select,textarea{font-family:inherit}
        ::-webkit-scrollbar{height:0;width:0}
        @keyframes pop{0%{transform:scale(.6);opacity:0}60%{transform:scale(1.15)}100%{transform:scale(1);opacity:1}}
        @keyframes fade{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
        @keyframes flip{0%,38%{opacity:0}50%,88%{opacity:1}100%{opacity:0}}
        @keyframes spin{to{transform:rotate(360deg)}}
        @keyframes fuelwave{from{transform:translateX(0)}to{transform:translateX(-50%)}}
        @keyframes fuelbob{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}
        .fa-wave{animation:fuelwave linear infinite;will-change:transform}
        .fa-bob{animation:fuelbob 8s ease-in-out infinite;will-change:transform}
        @keyframes weighGlow{0%,100%{box-shadow:0 0 0 1px rgba(129,140,248,.22),0 6px 20px -6px rgba(129,140,248,.35)}50%{box-shadow:0 0 0 1px rgba(129,140,248,.5),0 12px 34px -6px rgba(129,140,248,.75)}}
        .weigh-glow{animation:weighGlow 2.6s ease-in-out infinite;will-change:box-shadow}
        @keyframes proteinGlow{0%,100%{box-shadow:0 0 0 1px rgba(224,180,74,.22),0 6px 20px -6px rgba(224,180,74,.35)}50%{box-shadow:0 0 0 1px rgba(224,180,74,.55),0 12px 34px -6px rgba(224,180,74,.8)}}
        .protein-glow{animation:proteinGlow 2.6s ease-in-out infinite;will-change:box-shadow}
        @media (prefers-reduced-motion: reduce){.fa-wave,.fa-bob{animation:none}.weigh-glow{animation:none;box-shadow:0 0 0 1px rgba(129,140,248,.45),0 8px 26px -6px rgba(129,140,248,.55)}.protein-glow{animation:none;box-shadow:0 0 0 1px rgba(224,180,74,.5),0 8px 26px -6px rgba(224,180,74,.6)}}
      `}</style>
      {children}
    </div>
  );
}

// A local "protein's due" notification — same service-worker-first path the rest
// timer uses. Only fires while IronClad is running (the app can't wake itself in
// the background without a push server, which a no-backend PWA doesn't have).
function notifyProtein(doseText) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const body = `Aim for ${doseText || "25–40 g"} — keeps you on a 2–3 hr cadence.`;
  try {
    navigator.serviceWorker?.ready
      ?.then((reg) => reg.showNotification("Protein time", {
        body, tag: "ironclad-protein", renotify: true,
        icon: "./icon-192.png", badge: "./icon-192.png",
        data: { kind: "protein" },
        // An "Add a meal" button opens the add-a-meal flow straight from the
        // notification. (Platforms without notification-action support, e.g. iOS,
        // won't show the button; a plain tap on the reminder does the same.)
        actions: [
          { action: "add-meal", title: "Add a meal" },
        ],
      }))
      .catch(() => { try { new Notification("Protein time", { body }); } catch (e) { /* ignore */ } });
  } catch (e) {
    /* notifications unavailable */
  }
}

function Trainer({
  plan, me, selected, setSelected, progress, setProgress, logs, setLogs,
  meals, setMeals, favMeals, setFavMeals, subs, setSubs, extras, setExtras, rowSwaps, setRowSwaps, water, setWater,
  supps, setSupps, suppLog, setSuppLog, photos, setPhotos, showPhotos, setShowPhotos,
  weights, setWeights, targets, setTargets, mealPlan, setMealPlan,
  apiKey, model, onSetApiKey, onSetModel, wxKey, onSetWxKey, travel, onSetTravel,
  openLog, setOpenLog, video, setVideo,
  showHistory, setShowHistory,
  showSettings, setShowSettings, now, theme, onToggleTheme, onSwitchPerson,
}) {
  const [tab, setTab] = useState("train");
  const [showCopyMeals, setShowCopyMeals] = useState(false); // the copy/move-a-day's-meals picker
  const [showPlanModal, setShowPlanModal] = useState(false); // the import/generate flow
  const [planView, setPlanView] = useState(true); // Plan card vs the normal log, when a plan exists
  // Whether the nutrition goal also tunes the training prescription (device pref).
  const [tuneTraining, setTuneTrainingState] = useState(() => loadTuneTraining());
  const setTuneTraining = (v) => { setTuneTrainingState(v); saveTuneTraining(v); };
  // The goal id drives the tuning: cut · recomp · maintain · gain (recomp default).
  const goalId = targets?.goal || "recomp";
  const [showCoach, setShowCoach] = useState(false); // the AI coach — reachable from any tab
  // The Fuel compose form — including its in-flight loading state — lives here
  // (not in FuelCard) so a web/API lookup keeps running and stays visible when
  // you switch to another tab and back, instead of restarting.
  const [fuelCompose, setFuelCompose] = useState({ mode: null, draft: null, editingId: null, text: "", busy: false, busyLabel: "Reading the plate…", error: "" });
  const [rest, setRest] = useState(null); // { id, secs, label } — the sticky rest timer
  // The rest length you last picked, per exercise ({ [exName]: secs }) — so 1:30
  // on bench carries to bench's next set, not to the lateral raises after it.
  // Persisted on this device (loadRestPrefs/saveRestPrefs): closing the app
  // used to wipe it, which meant re-picking the same lengths every session.
  const [restPrefs, setRestPrefs] = useState(() => loadRestPrefs());
  const setRestPref = (exName, secs) =>
    setRestPrefs((p) => {
      const next = { ...p, [exName]: secs };
      saveRestPrefs(next);
      return next;
    });
  const [celebrate, setCelebrate] = useState(0); // bump to fire a confetti burst
  const [prFlash, setPrFlash] = useState(null); // { ex, e1rm, w, r } — a just-hit PR toast
  const [showMuscleTarget, setShowMuscleTarget] = useState(false); // the tap-a-muscle picker
  const [openEx, setOpenEx] = useState(null); // { blockName, ex } — the focused exercise modal
  const [openPeople, setOpenPeople] = useState({}); // the per-person day peek: which names are expanded
  const [prFire, setPrFire] = useState(0); // bump to set the screen edges alight on a PR
  const fireConfetti = () => setCelebrate((c) => c + 1);
  const fireBorder = () => setPrFire((c) => c + 1);
  useEffect(() => {
    if (!prFlash) return undefined;
    const t = setTimeout(() => setPrFlash(null), 4500);
    return () => clearTimeout(t);
  }, [prFlash]);
  const [lastBackup, setLastBackup] = useState(() => loadLastBackup());
  const [backupNudge, setBackupNudge] = useState(() => loadBackupNudge());
  const [backupBusy, setBackupBusy] = useState(false);
  const today = dateKey(now);
  const person = personById(plan, me);
  const other = partnerOf(plan, me);

  // ---- weekly summary ----
  // Recap of the most recently finished week (last Mon–Sun). Auto-pops once on
  // the first launch of a new week; re-openable from Insights.
  const [showWeekly, setShowWeekly] = useState(false);
  const lastWeek = useMemo(() => {
    const thisMon = mondayOf(today);
    return weeklySummary({
      meals, weights, logs,
      startKey: shiftKey(thisMon, -7),
      endKey: shiftKey(thisMon, -1),
    });
  }, [today, meals, weights, logs]);
  const weeklyCheckedFor = useRef(null);
  useEffect(() => {
    if (!me || weeklyCheckedFor.current === me) return;
    if (!lastWeek.hasActivity) return; // wait until this profile's data has loaded
    weeklyCheckedFor.current = me;
    if (lastWeek.endKey !== loadWeeklySeen(me)) setShowWeekly(true);
  }, [me, lastWeek]);
  const dismissWeekly = () => { saveWeeklySeen(me, lastWeek.endKey); setShowWeekly(false); };

  // ---- backup ----
  const exportBackup = async () => {
    setBackupBusy(true);
    try {
      const b = await downloadBackup();
      saveLastBackup(b.exportedAt);
      setLastBackup(b.exportedAt);
    } catch {
      /* the download didn't start; the button just re-enables to try again */
    } finally {
      setBackupBusy(false);
    }
  };
  const dismissBackupReminder = () => {
    const mk = monthKeyOf(now);
    saveBackupNudge(mk);
    setBackupNudge(mk);
  };
  const hasData =
    Object.keys(meals || {}).length > 0 ||
    Object.keys(weights || {}).length > 0 ||
    Object.keys(logs || {}).length > 0;
  // Distinct days of data — used to nudge a never-backed-up user once they've
  // built up enough to be worth losing, rather than waiting for month-end.
  const dataDays = (() => {
    const s = new Set([...Object.keys(meals || {}), ...Object.keys(weights || {})]);
    Object.values(logs || {}).forEach((entries) => (entries || []).forEach((e) => e?.date && s.add(e.date)));
    return s.size;
  })();
  const backupDue = backupReminderDue({ now, lastBackupISO: lastBackup, nudgedMonth: backupNudge, hasData, dataDays });

  // Morning weigh-in reminder: on the first open of a new day, if you're an
  // established logger and haven't weighed in yet (and haven't dismissed today).
  const [weighNudgeDay, setWeighNudgeDay] = useState(() => loadWeighNudge(me));
  useEffect(() => { setWeighNudgeDay(loadWeighNudge(me)); }, [me]);
  const weighDue = hasData && !weights?.[today] && weighNudgeDay !== today;
  const dismissWeighReminder = () => { saveWeighNudge(me, today); setWeighNudgeDay(today); };
  const [reminderWeight, setReminderWeight] = useState("");
  const logReminderWeight = () => {
    const lb = parseFloat(reminderWeight);
    if (Number.isFinite(lb) && lb > 0 && lb < 1000) { setWeight(today, lb); setReminderWeight(""); }
  };

  // Opt-in protein-dose reminders (state here; the scheduling effect lives below,
  // after resolvedTargets is defined).
  const [proteinAlerts, setProteinAlertsState] = useState(() => loadProteinAlerts(me));
  useEffect(() => { setProteinAlertsState(loadProteinAlerts(me)); }, [me]);
  const setProteinAlerts = (on) => { setProteinAlertsState(on); saveProteinAlerts(me, on); };

  // Weekly progress-photo reminder: once per calendar week (keyed by the week's
  // Sunday), nudge an established logger to snap a progress photo — unless they
  // already added one this week or dismissed the nudge. A photo a week turns
  // into a time-lapse the scale can't show.
  const weekStartKey = shiftKey(today, -new Date(`${today}T00:00:00`).getDay());
  const weekOf = (k) => shiftKey(k, -new Date(`${k}T00:00:00`).getDay());
  const photoThisWeek = photos?.length ? weekOf(photos[0].date) === weekStartKey : false;
  const [photoNudgeWeek, setPhotoNudgeWeek] = useState(() => loadPhotoNudge(me));
  useEffect(() => { setPhotoNudgeWeek(loadPhotoNudge(me)); }, [me]);
  const photoDue = hasData && !photoThisWeek && photoNudgeWeek !== weekStartKey;
  const dismissPhotoReminder = () => { savePhotoNudge(me, weekStartKey); setPhotoNudgeWeek(weekStartKey); };
  const openPhotosFromReminder = () => { dismissPhotoReminder(); setShowPhotos(true); };

  const agenda = useMemo(() => agendaFor(plan, me, selected), [plan, me, selected]);
  const week = useMemo(() => weekAgenda(plan, me, selected), [plan, me, selected]);
  const blocks = useMemo(() => {
    const raw = blocksFor(agenda);
    // The longer-row swap, taken: on a rowing day that also carries the ab
    // work, this person traded the Together block for a longer row. Their
    // day only — the block below is rebuilt, nothing shared changes.
    if (!rowSwaps[selected]) return raw;
    return raw.map((b) =>
      b.rowSwap
        ? {
            ...b,
            name: "Longer row",
            note: b.isTogether
              ? "You swapped today's ab work for a longer row. Your partner's ab work is unchanged."
              : "You swapped today's ab work for a longer row.",
            exercises: [b.rowSwap],
            isTogether: false,
            rowSwapped: true,
          }
        : b,
    );
  }, [agenda, rowSwaps, selected]);

  const toggleRowSwap = () => {
    const next = { ...rowSwaps };
    if (next[selected]) delete next[selected];
    else next[selected] = true;
    setRowSwaps(next);
    saveRowSwaps(me, next);
  };
  const rowSwapChipStyle = {
    display: "inline-flex", alignItems: "center", gap: 7, margin: "0 0 10px",
    padding: "6px 11px", borderRadius: 999, background: "var(--surface-2)",
    border: "1px solid var(--border-hi)", fontSize: 12, color: "var(--text)", cursor: "pointer",
  };

  // Everyone's day at a glance (Matt's ask, 2026-11-30): at the top of the
  // day view, one collapsible per person — tap a name to see exactly what
  // that person is doing today, exercise by exercise; collapse it to keep
  // scrolling. Read-only peek: no checks, no timers, and it never touches
  // the other person's own states (their subs, their row swap) — it's the
  // shared plan's prescription for them, machine-resolved like their own
  // view. Both phones compute both days identically from the shared plan.
  const peopleDays = useMemo(() => plan.people.map((p) => {
    const ag = agendaFor(plan, p.id, selected);
    const parts = [];
    if (ag.isRest) parts.push("Rest day");
    if (ag.trains) parts.push(ag.workout.title);
    if (ag.run) parts.push(ag.sprints ? "Run + sprints" : "Run");
    if (ag.recovery) parts.push("Mobility");
    if (ag.together) parts.push("Together core");
    return { person: p, agenda: ag, blocks: blocksFor(ag), summary: parts.join(" · ") };
  }), [plan, selected]);
  const togglePersonDay = (id) => setOpenPeople((o) => ({ ...o, [id]: !o[id] }));

  // Which week we're looking at, so the ‹ › nav can label it and offer a jump
  // back to today. Moving `selected` a week at a time lets you backfill or fix
  // any past day's meals, weigh-in or sets, not just the current week.
  const fmtDay = (k) => new Date(`${k}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const weekLabel = week.length ? `${fmtDay(week[0].date)} – ${fmtDay(week[week.length - 1].date)}` : "";
  const onThisWeek = week.some((a) => a.date === today);

  // Is every prescribed movement for a given day checked off? Powers the gold
  // "done" fill + green tick on the week strip. Counts progress entries for that
  // date (ignoring bonus "Extra" accessory work) against the day's exercise
  // count, so it's robust to weight-free/substitution renaming.
  const dayDone = (date) => {
    const ag = agendaFor(plan, me, date);
    if (ag.isRest) return false;
    const need = exercisesFor(ag).length;
    if (!need) return false;
    const prefix = `${date}::`;
    let have = 0;
    for (const k in progress) {
      if (!progress[k] || !k.startsWith(prefix)) continue;
      if (k.includes("##r")) continue; // per-round circuit marks — the station's plain key counts
      const blk = k.slice(prefix.length).split("::")[0];
      if (blk === "Added" || blk === "Extra") continue; // accessory work, not the plan
      have++;
    }
    return have >= need;
  };
  // Count the exercises under the same weight-free lens the rows are drawn with,
  // so the progress bar tallies the moves you're actually doing today.
  const machine = agenda.machine;
  // One place resolves a raw program exercise into what you actually train:
  // your personal substitution first, then the machine you're on, then the
  // weight-free swap. Used everywhere exercises are drawn so they all agree.
  // ...then the goal tuning (sets/reps only). Last in the chain so it bends the
  // prescription of whatever movement you actually end up doing — your sub, the
  // machine swap, the travel version — never which movement that is.
  const resolveEx = useCallback(
    (raw) => adaptExercise(forTravel(forMachine(forSub(raw, subs), machine), travel), goalId, tuneTraining),
    [subs, machine, travel, goalId, tuneTraining],
  );
  // The exercises in render order. Lets the exercise modal advance to the next
  // one when a set finishes an exercise.
  const flatExercises = useMemo(
    () => blocks.flatMap((b) => b.exercises.map((raw) => ({ blockName: b.name, ex: resolveEx(raw) }))),
    [blocks, resolveEx],
  );

  // The day's full list as rendered = the prescribed blocks plus anything you
  // tacked on from "Target a muscle", so the whole session is visible. Kept out
  // of flatExercises (above) so finishing an added move just closes rather than
  // jumping into the plan, and out of the progress bar / plan-done tick.
  const dayBlocks = useMemo(() => {
    const added = extras[selected] || [];
    return added.length
      ? [...blocks, { name: "Added", exercises: added, isExtra: true, note: "Accessory work you added on top of today's plan." }]
      : blocks;
  }, [blocks, extras, selected]);

  // ---- persistence ----
  const persistProgress = useCallback((next) => {
    setProgress(next);
    saveProgress(me, next);
  }, [me, setProgress]);

  const persistLogs = useCallback((next) => {
    setLogs(next);
    saveLogs(me, next);
  }, [me, setLogs]);

  // Set (or clear, with a null replacement) a personal exercise substitution.
  const swapExercise = (origName, replacement) => {
    const next = { ...subs };
    if (replacement && replacement.n) next[origName] = replacement;
    else delete next[origName];
    setSubs(next);
    saveSubs(me, next);
  };

  // Tack an accessory exercise onto the selected day (deduped by name), so it
  // shows in the day's list. Persisted the moment it's picked, before any sets.
  const persistExtras = (next) => { setExtras(next); saveExtras(me, next); };
  const addExtra = (ex) => {
    const day = extras[selected] || [];
    if (day.some((e) => e.n === ex.n)) return;
    persistExtras({ ...extras, [selected]: [...day, { n: ex.n, s: ex.s, d: ex.d }] });
  };
  const removeExtra = (name) => {
    const day = (extras[selected] || []).filter((e) => e.n !== name);
    const next = { ...extras };
    if (day.length) next[selected] = day; else delete next[selected];
    persistExtras(next);
    // Drop its completion mark too, so a removed move doesn't linger as "done".
    const k = `${selected}::Added::${name}`;
    if (progress[k]) { const p = { ...progress }; delete p[k]; persistProgress(p); }
  };

  // Completion is keyed by date (and block, so a Plank in the Together block
  // and a Plank inside the day's workout are tracked separately).
  const doneKey = (block, name) => `${selected}::${block}::${name}`;
  const isDone = (block, name) => !!progress[doneKey(block, name)];
  const toggle = (block, name) => {
    const k = doneKey(block, name);
    persistProgress({ ...progress, [k]: !progress[k] });
  };

  // Circuit progress — a station is done per round, so it needs its own keys.
  // The station's plain doneKey (which the day-completion bar counts) flips true
  // only once it's been checked in every round.
  const circuitKey = (block, name, round) => `${selected}::${block}::${name}##r${round}`;
  const isCircuitDone = (block, name, round) => !!progress[circuitKey(block, name, round)];
  const toggleCircuit = (block, name, round, rounds) => {
    const k = circuitKey(block, name, round);
    const next = { ...progress };
    if (next[k]) delete next[k]; else next[k] = true;
    const allRounds = Array.from({ length: rounds }, (_, i) => i + 1).every((r) => next[circuitKey(block, name, r)]);
    const mk = doneKey(block, name);
    if (allRounds) next[mk] = true; else delete next[mk];
    persistProgress(next);
  };

  // Mark every station of a round done in one shot — an auto-sequenced circuit
  // (e.g. a chained Sprint/Walk timer) finishes both stations back to back, and
  // two separate toggleCircuit calls in the same tick would each read the same
  // pre-update `progress` snapshot and clobber each other.
  const completeCircuitRound = (block, names, round, rounds) => {
    const next = { ...progress };
    names.forEach((name) => { next[circuitKey(block, name, round)] = true; });
    names.forEach((name) => {
      const allRounds = Array.from({ length: rounds }, (_, i) => i + 1).every((r) => next[circuitKey(block, name, r)]);
      const mk = doneKey(block, name);
      if (allRounds) next[mk] = true; else delete next[mk];
    });
    persistProgress(next);
  };

  // Finish an exercise from its modal: apply its master check, then open the
  // next not-yet-done exercise's modal — or close, if this was the last.
  // Mark an exercise done without moving on — so the row turns green (and the
  // confetti fires) the instant the last set is checked, while the modal stays
  // open on its Complete button.
  const markDone = (blockName, exName) => {
    const k = doneKey(blockName, exName);
    if (!progress[k]) persistProgress({ ...progress, [k]: true });
  };
  // Where a cardio timer saves its in-progress run — shared by the card and the
  // exercise sheet so both show the same clock.
  const cardioTimerKey = (blockName, names) => `${selected}::${blockName}::${names.join("+")}`;

  const completeAndAdvance = (blockName, exName) => {
    const k = doneKey(blockName, exName);
    if (!progress[k]) persistProgress({ ...progress, [k]: true });
    const idx = flatExercises.findIndex((f) => f.blockName === blockName && f.ex.n === exName);
    // idx < 0 means this wasn't one of the day's prescribed moves (e.g. targeted
    // accessory work) — just close rather than jumping into the plan.
    let next = null;
    if (idx >= 0) {
      for (let i = idx + 1; i < flatExercises.length; i++) {
        if (!isDone(flatExercises[i].blockName, flatExercises[i].ex.n)) { next = flatExercises[i]; break; }
      }
    }
    setOpenEx(next);
  };

  const logSet = (exName, weight, reps, restSecs) => {
    // Did this set just beat your all-time best estimated 1RM on this lift?
    // Compare against everything logged before it (needs prior history to count).
    const priorBest = (logs[exName] || []).reduce((m, e) => Math.max(m, bestE1RM(e)), 0);
    const setE1RM = e1rm(weight, reps);
    const isNewPR = priorBest > 0 && setE1RM > priorBest + 0.01;

    const next = { ...logs };
    const entries = next[exName] ? [...next[exName]] : [];
    let entry = entries.find((e) => e.date === selected);
    if (!entry) {
      entry = { date: selected, sets: [] };
    } else {
      entries.splice(entries.indexOf(entry), 1);
    }
    entry = { ...entry, sets: [...entry.sets, { w: weight, r: reps }] };
    entries.unshift(entry);
    next[exName] = entries;
    persistLogs(next);

    // Flag a new PR the instant it's logged (today only — not when back-filling
    // an old session). This shows the PR toast, but NOT confetti — confetti is
    // reserved for finishing the whole day (see the day-done effect below), so it
    // never fires mid-workout on an individual exercise.
    if (isNewPR && selected === today) {
      setPrFlash({ ex: exName, e1rm: Math.round(setE1RM), w: weight, r: reps });
      fireBorder(); // a PR sets the screen edges on fire
    }

    // Start the rest clock. Only for real strength sets logged on today — a
    // rest countdown for a workout you're back-filling from Tuesday is noise.
    // A saved per-exercise preference beats the caller's prescription: sets
    // logged from the quick panel pass the plan's rest, but if you've been
    // running this lift at 1:30, that's where the clock starts.
    const effRestSecs = restPrefs[exName] ?? restSecs;
    if (effRestSecs && selected === today) {
      setRest({ id: `${exName}-${entry.sets.length}-${Date.now()}`, secs: effRestSecs, label: exName });
    }
  };

  // Start the rest clock directly, without needing a set logged first — you tap
  // it when you rack the bar. Same sticky bar the auto-start uses; a fresh key
  // each tap restarts it cleanly. Explicit tap, so it runs on any viewed day.
  const startRest = (exName, secs) => {
    setRest({ id: `${exName}-rest-${Date.now()}`, secs, label: exName });
  };

  const removeSet = (exName, setIdx) => {
    const next = { ...logs };
    const entries = [...(next[exName] || [])];
    const entry = entries.find((e) => e.date === selected);
    if (!entry) return;
    const sets = entry.sets.filter((_, i) => i !== setIdx);
    next[exName] = sets.length
      ? entries.map((e) => (e.date === selected ? { ...e, sets } : e))
      : entries.filter((e) => e.date !== selected);
    persistLogs(next);
  };

  // Undo an accidental set-tick: drop today's most recent logged set for the
  // lift, so unchecking a set also un-logs it.
  const removeLastSet = (exName) => {
    const entry = (logs[exName] || []).find((e) => e.date === selected);
    if (entry?.sets?.length) removeSet(exName, entry.sets.length - 1);
  };

  // Clear an exercise's "done" mark — used when unchecking a set drops it below
  // complete, so the day card stops showing it as finished.
  const unmarkDone = (block, name) => {
    const k = doneKey(block, name);
    if (progress[k]) { const p = { ...progress }; delete p[k]; persistProgress(p); }
  };

  // ---- nutrition ----
  const persistMeals = (next) => { setMeals(next); saveMeals(me, next); };
  const persistWeights = (next) => { setWeights(next); saveWeights(me, next); };
  const persistTargets = (next) => { setTargets(next); saveTargets(me, next); };

  const addMeal = (meal) =>
    persistMeals({ ...meals, [selected]: [...(meals[selected] || []), meal] });

  // Open the add-a-meal flow straight from the protein reminder: jump to today
  // on the Fuel tab and pop the "+ Meal" sheet, so the notification IS the add
  // button — no landing on Fuel and hunting for it. The openMenu flag rides on
  // the (already-lifted) compose state, which FuelCard watches and then clears.
  const openAddMeal = () => {
    setSelected(today);
    setTab("fuel");
    setFuelCompose((c) => ({ ...c, mode: null, editingId: null, openMenu: true }));
  };

  // Route a notification tap (its "Add a meal" button, or a plain tap). A ref
  // keeps the effect mounted once while always calling the latest handler, and a
  // one-shot guard stops a cold-open ?n= param from firing twice under
  // StrictMode's double-mount.
  const notifRef = useRef(null);
  notifRef.current = { addMeal: openAddMeal };
  const notifParamDone = useRef(false);
  useEffect(() => {
    if (!notifParamDone.current) {
      notifParamDone.current = true;
      const n = new URLSearchParams(window.location.search).get("n");
      if (n === "addmeal") notifRef.current.addMeal();
      if (n) window.history.replaceState({}, "", window.location.pathname);
    }
    const onMsg = (e) => {
      if (e.data?.type === "notif" && e.data.intent === "add-meal") notifRef.current.addMeal();
    };
    navigator.serviceWorker?.addEventListener?.("message", onMsg);
    return () => navigator.serviceWorker?.removeEventListener?.("message", onMsg);
  }, []);

  // Fix a logged meal in place — a fat-fingered macro shouldn't mean delete and
  // re-add. Only the edited day is touched.
  const editMeal = (id, fields) =>
    persistMeals({
      ...meals,
      [selected]: (meals[selected] || []).map((m) => (m.id === id ? { ...m, ...fields } : m)),
    });

  // ---- meal plan (optional) ----
  const persistMealPlan = (next) => { setMealPlan(next); saveMealPlan(me, next); };

  // Check a planned meal off (log it) or un-check it (remove the logged copy).
  // The checkbox reads from the log — a logged meal carrying this planMealId is
  // "eaten" — so this only has to add or remove that meal. Logs onto the day the
  // plan card is showing, which is the selected day.
  const togglePlanMeal = (planned, checked) => {
    const dayMeals = meals[selected] || [];
    if (checked) {
      const logged = plannedToLogged(planned, {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        time: new Date().toTimeString().slice(0, 5),
      });
      persistMeals({ ...meals, [selected]: [...dayMeals, logged] });
    } else {
      const rest = dayMeals.filter((m) => m.planMealId !== planned.id);
      const next = { ...meals };
      if (rest.length) next[selected] = rest; else delete next[selected];
      persistMeals(next);
    }
  };

  const savePlanFromImport = (planObj) => {
    persistMealPlan(planObj);
    setShowPlanModal(false);
    setPlanView(true);
  };

  const onManagePlan = (action) => {
    if (action === "remove") persistMealPlan(null);
    else if (action === "replace") setShowPlanModal(true);
  };

  // ---- favourite meals ----
  const persistFavs = (next) => { setFavMeals(next); saveFavMeals(me, next); };

  const saveFavorite = (meal) => {
    const name = (meal.name || "Meal").trim();
    // One entry per name — re-saving updates the numbers rather than piling up.
    const rest = favMeals.filter((f) => f.name.toLowerCase() !== name.toLowerCase());
    persistFavs([
      // Keep the itemized breakdown too, so re-logging this later brings the
      // per-food detail back — not just the totals.
      { id: `fav-${Date.now()}`, name, kcal: meal.kcal, protein: meal.protein, carbs: meal.carbs, fat: meal.fat, sugar: meal.sugar, sodium: meal.sodium, fiber: meal.fiber, cholesterol: meal.cholesterol, items: meal.items?.length ? meal.items : undefined },
      ...rest,
    ].slice(0, 24));
  };

  const removeFavorite = (favId) => persistFavs(favMeals.filter((f) => f.id !== favId));

  // ---- progress photos ----
  const persistPhotos = (next) => { setPhotos(next); savePhotos(me, next); };

  const addPhoto = async (angle, file) => {
    const blob = await compressToBlob(file);
    const id = `ph-${me}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await putPhoto(id, blob);
    const date = dateKey(new Date());
    // One shot per angle per day — re-taking replaces the old one.
    const dup = photos.find((p) => p.date === date && p.angle === angle);
    if (dup) { try { await deletePhoto(dup.id); } catch { /* orphan is harmless */ } }
    persistPhotos([{ id, date, angle }, ...photos.filter((p) => !(p.date === date && p.angle === angle))]);
  };

  const removePhoto = async (id) => {
    try { await deletePhoto(id); } catch { /* metadata is the source of truth */ }
    persistPhotos(photos.filter((p) => p.id !== id));
  };

  // Re-log a saved favourite onto the selected day, timestamped now.
  const logFavorite = (fav) =>
    addMeal({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      time: new Date().toTimeString().slice(0, 5),
      name: fav.name, kcal: fav.kcal, protein: fav.protein, carbs: fav.carbs, fat: fav.fat, sugar: fav.sugar, sodium: fav.sodium, fiber: fav.fiber, cholesterol: fav.cholesterol,
      source: "favorite",
      items: fav.items?.length ? fav.items : undefined,
    });

  // Re-log any past meal from history onto the selected day, keeping its macros
  // and how it was originally logged (photo/web/etc.), timestamped now.
  const relogMeal = (m) =>
    addMeal({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      time: new Date().toTimeString().slice(0, 5),
      name: m.name, kcal: m.kcal, protein: m.protein, carbs: m.carbs, fat: m.fat, sugar: m.sugar, sodium: m.sodium, fiber: m.fiber, cholesterol: m.cholesterol,
      source: m.source && m.source !== "manual" ? m.source : "history",
      items: m.items?.length ? m.items : undefined,
    });

  const removeMeal = (id) => {
    const rest = (meals[selected] || []).filter((m) => m.id !== id);
    const next = { ...meals };
    // Drop the key entirely rather than leaving an empty array behind — an empty
    // day and an unlogged day must not look the same to the TDEE math, which
    // averages only the days you actually logged.
    if (rest.length) next[selected] = rest;
    else delete next[selected];
    persistMeals(next);
  };

  // Fix a wrong-day log: copy (or move) the whole selected day's meals onto
  // another date. Clones get fresh ids so the two days never share a meal id.
  // Moving also clears the source and jumps to the target so you can confirm.
  const copyMealsToDay = (targetKey, move) => {
    const src = meals[selected] || [];
    if (!src.length || targetKey === selected) { setShowCopyMeals(false); return; }
    const stamp = Date.now();
    const clones = src.map((m, i) => ({ ...m, id: `${stamp}-${i}-${Math.random().toString(36).slice(2, 6)}` }));
    const next = { ...meals, [targetKey]: [...(meals[targetKey] || []), ...clones] };
    if (move) delete next[selected];
    persistMeals(next);
    setShowCopyMeals(false);
    if (move) setSelected(targetKey);
  };

  // The weigh-in lives on Insights now. It defaults to today, but its own date
  // stepper can target a past day to backfill — so this takes the day key.
  const setWeight = (key, lb) => {
    const next = { ...weights };
    if (lb == null) delete next[key];
    else next[key] = lb;
    persistWeights(next);
  };

  // Add (or subtract, to correct an overshoot) water for the selected day, in oz.
  const addWater = (deltaOz) => {
    const oz = Math.max(0, (water[selected] || 0) + deltaOz);
    const next = { ...water };
    if (oz > 0) next[selected] = oz; else delete next[selected];
    setWater(next);
    saveWater(me, next);
  };

  // ---- supplements (self-defined checklist, no advice) ----
  const addSupp = (name, dose) => {
    const n = (name || "").trim();
    if (!n) return;
    const next = [...supps, { id: `supp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: n, dose: (dose || "").trim() }];
    setSupps(next);
    saveSupps(me, next);
  };
  const removeSupp = (id) => {
    const next = supps.filter((s) => s.id !== id);
    setSupps(next);
    saveSupps(me, next);
  };
  const toggleSupp = (id) => {
    const day = suppLog[selected] || [];
    const nextDay = day.includes(id) ? day.filter((x) => x !== id) : [...day, id];
    const next = { ...suppLog };
    if (nextDay.length) next[selected] = nextDay; else delete next[selected];
    setSuppLog(next);
    saveSuppLog(me, next);
  };

  // The calorie/protein targets shown on the day card are derived from the
  // measured TDEE, so they move as the measurement sharpens.
  const tdee = useMemo(
    () => estimateTDEE(meals, weights, today),
    [meals, weights, today],
  );
  const bodyweight = useMemo(
    () => weightTrend(weights, today).latest ?? weightTrend(weights, today).avg ?? null,
    [weights, today],
  );
  const resolvedTargets = useMemo(
    () => resolveTargets(targets, tdee, bodyweight),
    [targets, tdee, bodyweight],
  );

  // The weekly-summary insights that need your targets (which aren't defined
  // until here). Merged onto `lastWeek` when the recap is shown. Protein
  // adherence counts the days you cleared your goal; calorie balance is your
  // average intake measured against your target and the weekly move that gap is
  // worth. Both stay null until there's a target to measure against.
  const weeklyExtra = useMemo(() => {
    if (!lastWeek.hasActivity) return {};
    const keys = [];
    for (let k = lastWeek.startKey; k <= lastWeek.endKey; k = shiftKey(k, 1)) keys.push(k);

    let proteinDaysHit = null;
    if (resolvedTargets?.protein > 0) {
      proteinDaysHit = keys.filter((k) => (meals?.[k]?.length || 0) > 0 && mealTotals(meals[k]).protein >= resolvedTargets.protein).length;
    }

    let kcalBalance = null, kcalImpliedLb = null;
    if (resolvedTargets?.kcal > 0 && lastWeek.avgKcal) {
      kcalBalance = Math.round(lastWeek.avgKcal - resolvedTargets.kcal);
      kcalImpliedLb = Math.round(((kcalBalance * 7) / KCAL_PER_LB) * 10) / 10;
    }

    return {
      proteinDaysHit,
      proteinTarget: resolvedTargets?.protein || null,
      kcalTarget: resolvedTargets?.kcal || null,
      kcalBalance,
      kcalImpliedLb,
    };
  }, [lastWeek, resolvedTargets, meals]);

  // Protein reminder scheduling — when on, arm a one-shot notification for the
  // moment the next dose comes due (last dose + 2 hrs), re-armed whenever today's
  // meals or the protein target change. Fires only while the app is running.
  useEffect(() => {
    if (!proteinAlerts) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
    const c = proteinCadence(meals?.[today] || [], nowMin(), resolvedTargets?.protein);
    if (c.status !== "waiting" || c.nextDueMin == null) return; // only a future due time schedules
    const ms = (c.nextDueMin - nowMin()) * 60000;
    if (ms <= 0) return;
    const doseKey = `${today}:${c.lastDoseMin}`;
    const id = setTimeout(() => {
      if (loadProteinNotified(me) === doseKey) return; // this window already alerted
      saveProteinNotified(me, doseKey);
      notifyProtein(c.doseText);
    }, Math.min(ms, 2147483647));
    return () => clearTimeout(id);
  }, [proteinAlerts, meals, today, resolvedTargets?.protein, me]);

  // A due/overdue protein dose surfaces as a glowing banner on every tab (not
  // just Fuel) so the cadence is impossible to miss. Dismissable per dose window.
  const proteinCad = hasData
    ? proteinCadence(meals?.[today] || [], now.getHours() * 60 + now.getMinutes(), resolvedTargets?.protein)
    : null;
  const proteinDoseKey = proteinCad?.lastDoseMin != null ? `${today}:${proteinCad.lastDoseMin}` : "";
  const [proteinBannerHidden, setProteinBannerHidden] = useState("");
  const proteinDue =
    proteinCad && (proteinCad.status === "due" || proteinCad.status === "overdue") && proteinBannerHidden !== proteinDoseKey;
  const dismissProteinBanner = () => setProteinBannerHidden(proteinDoseKey);
  // Everything the coach sees, built once here so it's the same from any tab.
  const coach = useMemo(
    () => coachContext({ meals, weights, logs, targets, today }),
    [meals, weights, logs, targets, today],
  );
  const waterTarget = useMemo(() => waterTargetOz(bodyweight), [bodyweight]);

  const sessionOn = (exName, date) => (logs[exName] || []).find((e) => e.date === date) || null;
  const lastSession = (exName) =>
    (logs[exName] || []).find((e) => e.date !== selected && e.date < selected) || null;

  // A personal best: this day's best estimated 1RM for the lift beats every
  // prior session. Needs prior history — a first-ever session isn't a "PR".
  const isPR = (exName, date) => {
    const entries = logs[exName] || [];
    const todayEntry = entries.find((e) => e.date === date);
    if (!todayEntry?.sets?.length) return false;
    const todayBest = bestE1RM(todayEntry);
    if (todayBest <= 0) return false;
    const priorBest = Math.max(0, ...entries.filter((e) => e.date < date).map((e) => bestE1RM(e)));
    return priorBest > 0 && todayBest > priorBest + 0.01;
  };

  const loggedExercises = Object.keys(logs).filter((k) => (logs[k] || []).length > 0).sort();

  const exportCSV = () => {
    const rows = [["date", "exercise", "set", "weight_lb", "reps"]];
    Object.keys(logs).forEach((exName) => {
      [...logs[exName]]
        .sort((a, b) => a.date.localeCompare(b.date))
        .forEach((entry) => {
          entry.sets.forEach((s, i) => rows.push([entry.date, exName, i + 1, s.w, s.r]));
        });
    });
    const csv = rows
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ironclad-${person.name.toLowerCase().replace(/\s+/g, "-")}-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Meals → CSV, for anyone who wants their nutrition data in a spreadsheet.
  // One row per logged meal; weigh-ins and workouts have their own exports.
  const exportMealsCSV = () => {
    const nz = (v) => Math.round(Number(v) || 0);
    const rows = [["date", "time", "meal", "kcal", "protein_g", "carbs_g", "fat_g", "source"]];
    Object.keys(meals).sort().forEach((date) => {
      (meals[date] || []).forEach((m) => {
        rows.push([date, m.time || "", m.name || "", nz(m.kcal), nz(m.protein), nz(m.carbs), nz(m.fat), m.source || ""]);
      });
    });
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `ironclad-meals-${person.name.toLowerCase().replace(/\s+/g, "-")}-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // How long since the last weigh-in — for a gentle nudge on Fuel, since missed
  // weigh-ins are what quietly weaken the whole TDEE estimate.
  const lastWeighDate = Object.keys(weights).sort().pop() || null;
  const weighGap = lastWeighDate ? daysBetween(lastWeighDate, today) : null;
  const weighNudge = !weights[today] && lastWeighDate && weighGap >= 3;

  // ---- progress for the selected day ----
  // Count the exact rows that render (flatExercises = blocksFor + the same
  // resolution the rows use), so the bar can never disagree with the checkmarks
  // you see. Counting a separate exercisesFor list is what let a run — labelled
  // "Run" there but "Your ride" in the rows — read as done in the row yet never
  // tick the bar, sticking it at 9/10.
  const total = flatExercises.length;
  const complete = flatExercises.filter((f) => isDone(f.blockName, f.ex.n)).length;
  const pct = total ? (complete / total) * 100 : 0;
  const allDone = total > 0 && complete === total;

  // Confetti the moment the day flips from unfinished to fully done — however the
  // last exercise got checked (its sets in the modal, or its checkmark on the
  // list). Guarded on `selected` so navigating onto (or off) an already-finished
  // day never sets it off — only a real completion of the day you're looking at.
  const dayDoneRef = useRef({ done: allDone, day: selected });
  useEffect(() => {
    const prev = dayDoneRef.current;
    if (allDone && !prev.done && prev.day === selected) fireConfetti();
    dayDoneRef.current = { done: allDone, day: selected };
  }, [allDone, selected]);

  const resetDay = () => {
    const next = { ...progress };
    flatExercises.forEach((f) => delete next[doneKey(f.blockName, f.ex.n)]);
    // also drop any per-round circuit marks for this day
    Object.keys(next).forEach((k) => { if (k.startsWith(`${selected}::`) && k.includes("##r")) delete next[k]; });
    persistProgress(next);
  };

  // ---- midnight countdown (now real: completion is keyed by date) ----
  const endOfDay = new Date(now);
  endOfDay.setHours(24, 0, 0, 0);
  const secsLeft = Math.max(0, Math.floor((endOfDay - now) / 1000));
  const cd = {
    h: String(Math.floor(secsLeft / 3600)).padStart(2, "0"),
    m: String(Math.floor((secsLeft % 3600) / 60)).padStart(2, "0"),
    s: String(secsLeft % 60).padStart(2, "0"),
  };

  const warmup = agenda.workout?.warmup?.[machine] ?? agenda.workout?.warmup?.treadmill;

  // The day's header, in plain words: what you're doing, what your partner
  // is doing, and what you're doing together. Each line is a main item plus
  // an optional muted detail — no flavor text, no prose.
  const youLine = agenda.isRest
    ? { main: "Rest day" }
    : agenda.trains
      ? { main: agenda.workout.title, detail: [agenda.workout.subtitle, machine ? MACHINE_NAME[machine] : null].filter(Boolean).join(" · ") }
      : agenda.run
        ? { main: agenda.run.n, detail: [agenda.run.mins, machine ? MACHINE_NAME[machine] : null].filter(Boolean).join(" · ") }
        : { main: "Mobility", detail: "Walking and stretching" };
  const partnerLine = agenda.isRest
    ? { main: "Rest day" }
    : agenda.partner.trains
      ? { main: agenda.partner.workout.title, detail: agenda.partner.machine ? MACHINE_NAME[agenda.partner.machine] : null }
      : agenda.partner.runs
        ? { main: `Out for a ${RUN_WORD[agenda.partner.machine] ?? "run"}`, detail: agenda.partner.machine ? MACHINE_NAME[agenda.partner.machine] : null }
        : { main: "Mobility", detail: "Walking and stretching" };
  const togetherLine = agenda.isRest
    ? { main: "Both off" }
    : agenda.together
      ? { main: "Core block", detail: TOGETHER.exercises.map((e) => e.n).join(" · ") }
      : { main: "Nothing today" };
  // The summary rows' icons, following the old partner card's logic: the
  // machine you're on, a dumbbell for a lifting day, a moon for the rest day.
  const youIcon = agenda.isRest ? "moon" : agenda.trains ? "dumbbell" : agenda.run ? (MACHINE_ICON[machine] ?? "run") : "stretch";
  const partnerIcon = agenda.isRest ? "moon" : agenda.partner.trains ? "dumbbell" : agenda.partner.runs ? (MACHINE_ICON[agenda.partner.machine] ?? "run") : "stretch";

  return (
    <Shell>
      {/* Header */}
      <div style={S.header}>
        <div>
          <div style={S.brand}>IRON<span style={{ color: ACCENT }}>CLAD</span></div>
          <div style={S.tagline}>One gym · two people</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
          <div style={S.countdown}>
            <div style={S.cdLabel}>Day resets in</div>
            <div style={S.cdTime}>{cd.h}:{cd.m}:{cd.s}</div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button style={S.statsBtn} onClick={() => setShowHistory(true)}>
              <Icon name="chart" size={15} /> Progress
            </button>
            <button
              style={{ ...S.statsBtn, padding: "7px 10px" }}
              onClick={onToggleTheme}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
            </button>
            <button style={{ ...S.statsBtn, padding: "7px 10px" }} onClick={() => setShowSettings(true)} aria-label="Settings">
              <Icon name="settings" size={16} />
            </button>
          </div>
        </div>
      </div>

      {/* End-of-month nudge: get a copy of your data off this phone. There's no
          server, so this file is the only way back from a cleared browser. */}
      {backupDue && (
        <div style={S.backupBanner}>
          <span style={{ color: ACCENT, display: "grid", placeItems: "center", flex: "0 0 auto" }}>
            <Icon name="download" size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text)" }}>Back up your data</div>
            <div style={{ fontSize: 12, color: "var(--text-mute)", lineHeight: 1.45, marginTop: 1 }}>
              End of the month — save a copy to this phone in case it ever gets wiped.
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "0 0 auto" }}>
            <button style={{ ...S.btnAccent, padding: "7px 12px", fontSize: 12.5 }} onClick={exportBackup} disabled={backupBusy}>
              {backupBusy ? "Saving…" : "Export"}
            </button>
            <button style={{ ...S.btnGhost, padding: "5px 12px", fontSize: 11.5 }} onClick={dismissBackupReminder}>
              Later
            </button>
          </div>
        </div>
      )}

      {/* Morning weigh-in reminder — first open of a new day, if you haven't
          logged today's weight yet. Type it right here to log it on the spot. */}
      {weighDue && (
        <div
          className="weigh-glow"
          style={{
            ...S.backupBanner,
            border: "1px solid rgba(129,140,248,.5)",
            background: "rgba(129,140,248,.09)",
          }}
        >
          <span style={{ color: ACCENT, display: "grid", placeItems: "center", flex: "0 0 auto" }}>
            <Icon name="scale" size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text)" }}>Morning weigh-in</div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 7, flexWrap: "wrap" }}>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                autoFocus={false}
                placeholder="lb"
                value={reminderWeight}
                onChange={(e) => setReminderWeight(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && logReminderWeight()}
                style={{ ...S.weighInput, width: 78, padding: "8px 10px" }}
              />
              <button
                style={{ ...S.btnAccent, padding: "9px 16px", fontSize: 13, opacity: parseFloat(reminderWeight) > 0 ? 1 : 0.5 }}
                disabled={!(parseFloat(reminderWeight) > 0)}
                onClick={logReminderWeight}
              >
                Log
              </button>
              <button style={{ ...S.btnGhost, padding: "8px 12px", fontSize: 12, marginLeft: "auto" }} onClick={dismissWeighReminder}>
                Later
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Weekly progress-photo reminder — once a week, nudge a photo so the
          months add up to a time-lapse. Opens the photo capture right here. */}
      {photoDue && (
        <div style={S.backupBanner}>
          <span style={{ color: ACCENT, display: "grid", placeItems: "center", flex: "0 0 auto" }}>
            <Icon name="camera" size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text)" }}>Weekly progress photo</div>
            <div style={{ fontSize: 12, color: "var(--text-mute)", lineHeight: 1.45, marginTop: 1 }}>
              Same pose, same light — a shot a week becomes a time-lapse the scale can't show.
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "0 0 auto" }}>
            <button style={{ ...S.btnAccent, padding: "7px 12px", fontSize: 12.5 }} onClick={openPhotosFromReminder}>
              Take photo
            </button>
            <button style={{ ...S.btnGhost, padding: "5px 12px", fontSize: 11.5 }} onClick={dismissPhotoReminder}>
              Later
            </button>
          </div>
        </div>
      )}

      {/* Protein-due alert — a glowing banner on every tab except Fuel (where the
          inline cadence tip already covers it), so a due dose is impossible to
          miss wherever you are in the app. */}
      {proteinDue && tab !== "fuel" && (
        <div
          className="protein-glow"
          style={{ ...S.backupBanner, border: "1px solid rgba(224,180,74,.5)", background: "rgba(224,180,74,.1)" }}
        >
          <span style={{ color: "#E0B44A", display: "grid", placeItems: "center", flex: "0 0 auto" }}>
            <Icon name="clock" size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text)" }}>Protein due</div>
            <div style={{ fontSize: 12, color: "var(--text-mute)", lineHeight: 1.45, marginTop: 1 }}>{proteinCad.text}</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "0 0 auto" }}>
            <button
              style={{ background: "#E0B44A", border: "none", color: "#2a2410", borderRadius: 10, padding: "7px 14px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
              onClick={() => { dismissProteinBanner(); openAddMeal(); }}
            >
              Log
            </button>
            <button style={{ ...S.btnGhost, padding: "5px 12px", fontSize: 11.5 }} onClick={dismissProteinBanner}>
              Later
            </button>
          </div>
        </div>
      )}

      {/* Who's who + the week — shared by Train and Fuel (Insights is standalone) */}
      {tab !== "insights" && (
      <>
      <div style={S.whoRow}>
        <button style={S.whoChip} onClick={() => setShowSettings(true)}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: ACCENT }} />
          {person.name}
        </button>
        <span style={S.whoChipPartner}>with {other.name}</span>
      </div>

      {/* Week navigation — step back to any past week to log a missed weigh-in,
          meal or set; jump straight back to today when you've wandered off. The
          nav and the 7-day grid share one inset panel so the calendar is a
          self-contained block with space around it. */}
      <div style={S.weekCard}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 9 }}>
        <button style={S.weekNav} onClick={() => setSelected(shiftKey(selected, -7))} aria-label="Previous week">‹</button>
        <div style={{ flex: 1, textAlign: "center", fontSize: 12, color: "var(--text-mute)", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          {onThisWeek ? "This week" : weekLabel}
          {!onThisWeek && (
            <button style={S.resetBtn} onClick={() => setSelected(today)}>today</button>
          )}
        </div>
        <button style={S.weekNav} onClick={() => setSelected(shiftKey(selected, 7))} aria-label="Next week">›</button>
      </div>

      <div style={{ ...S.weekRow, marginBottom: 0 }}>
        {week.map((a) => {
          const active = a.date === selected;
          const yours = !a.isRest;
          const done = dayDone(a.date);
          const label = a.isRest
            ? "Rest"
            : a.trains
              ? a.workout.short
              : a.run
                ? ({ bike: "Ride", rower: "Row" }[a.run.machine] ?? "Run")
                : "Mobility";
          return (
            <button
              key={a.date}
              onClick={() => { setSelected(a.date); setOpenLog(null); }}
              style={{
                ...S.weekCell,
                ...(yours ? S.weekCellYours : {}),
                ...(done ? S.weekCellDone : {}),
                ...(active ? S.weekCellActive : {}),
              }}
            >
              {done && <span style={S.weekCheck}><Icon name="check" size={10} strokeWidth={3} /></span>}
              {a.date === today && !done && <span style={S.todayDot} />}
              <div style={S.weekDow}>{DOW[a.weekday - 1]}</div>
              <div style={{ ...S.weekWorkout, color: a.trains ? ACCENT : "var(--text-mute)" }}>{label}</div>
              {/* the partner's day, at a glance — the name is dropped because
                  it's always the same partner, so their workout + the together
                  ✦ is all that needs to fit in a narrow cell. */}
              <div style={S.weekMeta}>
                {a.isRest ? "both" : a.partner.trains ? a.partner.workout.short : ""}
                {a.together ? " ✦" : ""}
              </div>
            </button>
          );
        })}
      </div>
      </div>
      </>
      )}

      {/* ============ TRAIN ============ */}
      {tab === "train" && (
      <>
      {/* Everyone's day — a collapsible per person, at the top of the day
          view, right before the You / partner / Together summary (Matt's
          placement, 2026-11-30). Tap a name to see that person's full list
          for the selected day; collapse it to move on. Read-only. */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1.2, textTransform: "uppercase", color: "var(--text-dim)", margin: "0 2px 8px" }}>
          Everyone's day
        </div>
        {peopleDays.map(({ person: p, agenda: ag, blocks: pBlocks, summary }) => {
          const open = !!openPeople[p.id];
          return (
            <div key={p.id} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 16, marginBottom: 10, overflow: "hidden" }}>
              <button
                onClick={() => togglePersonDay(p.id)}
                aria-expanded={open}
                style={{
                  display: "flex", alignItems: "center", gap: 8, width: "100%",
                  background: "var(--surface-2)", border: "none", padding: "12px 14px",
                  cursor: "pointer", fontFamily: "inherit", textAlign: "left",
                }}
              >
                <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text)" }}>{p.name}</span>
                <span style={{ fontSize: 12.5, color: "var(--text-dim)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{summary}</span>
                <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, color: ACCENT, fontWeight: 700, flexShrink: 0 }}>
                  {open ? "Hide" : "Show"}
                  <Icon name="chevron" size={14} style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .2s ease" }} />
                </span>
              </button>
              {open && (
                <div style={{ padding: "4px 14px 12px" }}>
                  {pBlocks.length === 0 && (
                    <div style={{ ...S.blockNote, marginTop: 8 }}>Rest day — nothing scheduled.</div>
                  )}
                  {pBlocks.map((b, bi) => (
                    <div key={bi} style={{ marginTop: 10 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", color: b.isTogether ? ACCENT : "var(--text-dim)" }}>
                        {{ "Your run": "Run", "Your ride": "Ride", "Your row": "Row" }[b.name] || b.name}
                        {b.isTogether ? ` · with ${plan.people.find((q) => q.id !== p.id)?.name ?? ""}` : ""}
                      </div>
                      {b.exercises.map((raw, ei) => {
                        const ex = forMachine(raw, ag.machine);
                        return (
                          <div key={ei} style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "5px 0", borderBottom: "1px solid var(--border)" }}>
                            <div style={{ flex: 1, minWidth: 0, fontSize: 14, color: "var(--text)" }}>{ex.n}</div>
                            <div style={{ fontSize: 12.5, color: "var(--text-dim)", textAlign: "right" }}>{ex.s}</div>
                          </div>
                        );
                      })}
                      {b.rowSwap && (
                        <div style={S.blockNote}>Or swap the ab work for a longer row — 15 min.</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* The day */}
      <div style={S.dayCard} key={selected}>
        <div style={{ animation: "fade .4s ease" }}>
          {/* The day in plain words: you, your partner, and what's together.
              The workouts themselves are the blocks below. */}
          {[
            { label: "You", line: youLine, icon: youIcon },
            { label: other.name, line: partnerLine, icon: partnerIcon },
            { label: "Together", line: togetherLine, icon: "sparkle", accent: !!agenda.together },
          ].map(({ label, line, icon, accent }, i) => (
            <div key={label} style={{ ...S.sumRow, ...(i > 0 ? { borderTop: "1px solid var(--border)" } : { paddingTop: 2 }) }}>
              <div style={{ ...S.sumTile, ...(accent ? { color: ACCENT, borderColor: "rgba(129,140,248,.35)" } : {}) }}>
                <Icon name={icon} size={17} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ ...S.sumLabel, ...(accent ? { color: ACCENT } : {}) }}>{label}</div>
                <div>
                  <span style={S.sumMain}>{line.main}</span>
                  {line.detail ? <span style={S.sumDetail}> · {line.detail}</span> : null}
                </div>
              </div>
            </div>
          ))}
          {warmup && agenda.trains && (
            <div style={{ ...S.warmup, display: "flex", alignItems: "center", gap: 6, marginTop: 10 }}>
              <Icon name="flame" size={14} style={{ color: ACCENT }} /> Warm-Up · {warmup}
            </div>
          )}

          {total > 0 && (
            <>
              <div style={S.progBar}>
                <div style={{ ...S.progFill, width: `${pct}%` }} />
              </div>
              <div style={S.progText}>
                {complete}/{total} complete
                {allDone && <span style={{ color: ACCENT, fontWeight: 700 }}> — Day crushed</span>}
                {complete > 0 && <button style={S.resetBtn} onClick={resetDay}>reset</button>}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Weights or no weights — its own section, right after the day's
          summary. Phone-only; it never touches the shared plan or your
          partner's week. */}
      {!agenda.isRest && (
        <div style={{ marginBottom: 14, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 16, padding: 12 }}>
          <div style={S.segRow}>
            <button
              style={{ ...S.seg, ...(!travel ? S.segActive : {}), fontSize: 12, padding: "8px 4px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}
              onClick={() => onSetTravel(false)}
            >
              <Icon name="dumbbell" size={14} /> Full gym
            </button>
            <button
              style={{ ...S.seg, ...(travel ? S.segActive : {}), fontSize: 12, padding: "8px 4px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}
              onClick={() => onSetTravel(true)}
            >
              <Icon name="plane" size={13} /> Weight-free
            </button>
          </div>
          {travel && (
            <div style={{ ...S.blockNote, marginTop: 6 }}>
              Every barbell and dumbbell lift is swapped for a bodyweight version that trains the same
              movement — your runs and planks carry over. This phone only; it doesn't touch {other.name}'s week.
            </div>
          )}
        </div>
      )}

      {/* Target a muscle — a blown-up, tappable body map for adding accessory
          work on top of the day's plan. */}
      <button
        style={{ ...S.btnGhost, width: "100%", marginTop: 2, marginBottom: 14, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8 }}
        onClick={() => setShowMuscleTarget(true)}
      >
        <Icon name="stretch" size={16} style={{ color: ACCENT }} />
        <span><span style={{ color: "var(--text-dim)", fontWeight: 400 }}>Optional · </span>Add a target muscle group for today</span>
      </button>

      {(agenda.trains || blocks.length > 0) && (
        <Hint id="train">
          Tap any exercise to open it — check off each set as you finish, a rest timer runs
          between sets, and planks get a stopwatch. Runs and walks get a countdown bar that moves to the next interval on its own. The last set checks the whole exercise off.
        </Hint>
      )}

      {/* Goal tuning tag — so the sets/reps differing from the base program is
          transparent, never a mystery. Only on training days, and only when the
          goal actually bends the numbers (cut/build with tuning on). */}
      {blocks.length > 0 && goalTuneNote(goalId, tuneTraining) && (
        <div style={{ display: "inline-flex", alignItems: "center", gap: 7, margin: "0 0 12px", padding: "6px 11px", borderRadius: 999, background: "var(--surface-2)", border: "1px solid var(--border-hi)", fontSize: 11.5, color: "var(--text-mute)" }}>
          <Icon name="dumbbell" size={13} style={{ color: ACCENT }} />
          {goalTuneNote(goalId, tuneTraining)}
        </div>
      )}

      {/* Blocks — the prescribed plan, plus any accessory work you added */}
      {dayBlocks.map((block, bi) => (
        <div key={bi} style={S.block}>
          <div style={{ ...S.blockName, ...(block.isTogether || block.isExtra ? S.blockNameTogether : {}), display: "flex", alignItems: "center", gap: 6 }}>
            {block.isTogether && <Icon name="sparkle" size={12} />}
            {block.isExtra && <Icon name="plus" size={12} />}
            {block.isTogether ? `${block.name} · with ${other.name}` : block.name}
          </div>
          {(block.isTogether || block.isRecovery || block.isExtra || block.rowSwapped) && (
            <div style={S.blockNote}>{block.note}</div>
          )}
          {block.rowSwap && !block.rowSwapped && (
            <button style={rowSwapChipStyle} onClick={toggleRowSwap}>
              Rather row? Swap today's ab work for a longer row — 15 min
            </button>
          )}
          {block.rowSwapped && (
            <button style={rowSwapChipStyle} onClick={toggleRowSwap}>
              Back to the ab work
            </button>
          )}

          {block.circuit ? (
            <CircuitBlock
              rounds={block.circuit.rounds}
              restSecs={block.circuit.restSecs}
              auto={!!block.circuit.auto}
              persistKey={`${selected}::${block.name}`}
              stations={block.exercises.map((raw) => { const ex = resolveEx(raw); return { ex }; })}
              isStationDone={(name, round) => isCircuitDone(block.name, name, round)}
              onToggleStation={(name, round) => toggleCircuit(block.name, name, round, block.circuit.rounds)}
              onCompleteRound={(names, round) => completeCircuitRound(block.name, names, round, block.circuit.rounds)}
              onOpenEx={(ex) => setOpenEx({ blockName: block.name, ex, circuit: true, auto: !!block.circuit.auto })}
            />
          ) : (
          <>
          {block.exercises.map((raw, ei) => {
            const ex = resolveEx(raw);
            const done = isDone(block.name, ex.n);
            const tSession = sessionOn(ex.n, selected);
            const pr = isPR(ex.n, selected);
            const muscles = musclesFor(ex);
            const full = muscles.includes("fullbody");
            // A timed walk/jog/ride (a finisher, the off-day run, the mobility
            // walk) gets the same draining-meter timer as the sprint circuits,
            // right on the card; it checks the exercise off when the clock runs
            // out. The timer card carries the check itself, so a timed cardio
            // exercise renders as that one section — no separate row under it.
            const runTimer = ex.d === "cardio" && ex.timer && !block.isExtra && (
              <IntervalTimer
                key={cardioTimerKey(block.name, [ex.n])}
                stations={[{ ex }]}
                persistKey={cardioTimerKey(block.name, [ex.n])}
                onOpenEx={(e) => setOpenEx({ blockName: block.name, ex: e })}
                onComplete={() => markDone(block.name, ex.n)}
                done={done}
                onToggleDone={() => toggle(block.name, ex.n)}
              />
            );
            return (
              <React.Fragment key={ei}>
              {runTimer}
              {!runTimer && (
              <div
                style={{
                  ...S.exRow,
                  ...(block.isTogether ? S.exRowTogether : {}),
                  ...(done ? S.exRowDone : {}),
                  ...(block.isExtra ? S.exRowExtra : {}),
                }}
              >
                {/* the whole card opens the exercise modal */}
                <div
                  onClick={() => setOpenEx({ blockName: block.name, ex })}
                  style={{ display: "flex", alignItems: "center", gap: 12, flex: 1, minWidth: 0, cursor: "pointer" }}
                >
                  <div style={S.demoWrap}>
                    {/* cacheOnly: rows show the real animation once the modal
                        has paid for it, but never spend a request themselves. */}
                    <ExerciseGif
                      name={ex.n}
                      size={56}
                      cacheOnly
                      fallback={<Demo kind={DEMOS[ex.d]?.kind || "core"} name={ex.n} size={56} />}
                    />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ ...S.exName, ...(done ? { textDecoration: "line-through", color: "#6f9c82" } : {}) }}>
                      {ex.n}
                      {pr && <span style={S.prBadge}><Icon name="star" size={10} /> PR</span>}
                      {ex.rotating && <span style={S.rotTag}>Rotating</span>}
                    </div>
                    <div style={S.exSets}>
                      {ex.s}
                      {tSession ? <span style={{ color: ACCENT }}> · {tSession.sets.length} logged</span> : null}
                    </div>
                    <div style={S.muscleRow}>
                      <div style={S.muscleText}>
                        <div style={S.muscleLabel}>Targets</div>
                        <div style={S.muscleList}>
                          {full ? (
                            "Full body"
                          ) : (
                            muscles.map((m, i) => (
                              <span key={m} style={i === 0 ? S.musclePrimary : undefined}>
                                {MUSCLE_LABELS[m]}
                                {i < muscles.length - 1 ? " · " : ""}
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => toggle(block.name, ex.n)}
                  style={{ ...S.check, ...(done ? S.checkDone : {}) }}
                  aria-label="complete"
                >
                  {done ? <span style={{ animation: "pop .35s ease" }}>✓</span> : ""}
                </button>
                {block.isExtra && (
                  <button
                    onClick={() => removeExtra(ex.n)}
                    style={{ background: "transparent", border: "none", color: "var(--text-dim)", cursor: "pointer", padding: "4px 6px 4px 2px", fontSize: 17, fontFamily: "inherit", lineHeight: 1 }}
                    aria-label={`Remove ${ex.n} from today`}
                    title="Remove from today"
                  >
                    ×
                  </button>
                )}
              </div>
              )}
              </React.Fragment>
            );
          })}
          </>
          )}
        </div>
      ))}

      {!agenda.isRest && (
        <div style={S.footer}>
          Progression: add 5 lb to upper-body lifts and 5–10 lb to lower-body lifts every
          1–2 weeks once you hit all reps with clean form. Keep 1–2 reps in reserve.
        </div>
      )}
      </>
      )}

      {/* ============ FUEL ============ */}
      {tab === "fuel" && (
      <>
        {weighNudge && (
          <div style={{ ...S.backupBanner, background: "rgba(224,180,74,.07)", borderColor: "rgba(224,180,74,.28)" }}>
            <span style={{ color: "#E0B44A", display: "grid", placeItems: "center", flex: "0 0 auto" }}>
              <Icon name="scale" size={18} />
            </span>
            <div style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: "var(--text-2)", lineHeight: 1.45 }}>
              {weighGap} days since your last weigh-in. A quick one this morning keeps your TDEE and trend honest.
            </div>
            {selected !== today && (
              <button style={{ ...S.btnGhost, padding: "6px 12px", fontSize: 12 }} onClick={() => { setSelected(today); }}>
                Today
              </button>
            )}
          </div>
        )}
        <div style={S.fuelDayHead}>
          {selected === today ? "Today" : DOW[agenda.weekday - 1]}
          <span style={{ color: "var(--text-faint)" }}>· {selected.slice(5).replace("-", "/")}</span>
          {agenda.isRest && <span style={{ color: "var(--text-faint)" }}>· rest day</span>}
        </div>

        {/* meal-plan controls: a Plan/Log toggle when a plan is active, otherwise
            the (optional) way in. Nothing here changes normal logging — with no
            plan and the toggle untouched, the Fuel tab is exactly as before. */}
        {mealPlan ? (
          <div style={{ display: "flex", gap: 2, background: "var(--surface)", border: "1px solid var(--border-hi)", borderRadius: 12, padding: 4, marginBottom: 14 }}>
            {[["plan", "Plan"], ["log", "Log"]].map(([id, label]) => {
              const on = (id === "plan") === planView;
              return (
                <button
                  key={id}
                  onClick={() => setPlanView(id === "plan")}
                  style={{ flex: 1, fontFamily: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer", padding: "8px 10px", borderRadius: 9, border: "none", background: on ? "rgba(129,140,248,.12)" : "transparent", color: on ? ACCENT : "var(--text-dim)", boxShadow: on ? "inset 0 0 0 1px rgba(129,140,248,.4)" : "none" }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        ) : !agenda.isRest && (
          <button
            onClick={() => setShowPlanModal(true)}
            style={{ ...S.statsBtn, width: "100%", justifyContent: "center", padding: "11px 12px", marginBottom: 14, fontSize: 13 }}
          >
            <Icon name="utensils" size={15} /> Follow a meal plan
          </button>
        )}

        {mealPlan && planView ? (
          <MealPlanCard
            plan={mealPlan}
            dayMeals={meals[selected] || []}
            selected={selected}
            isToday={selected === today}
            water={water[selected] || 0}
            waterTarget={waterTarget}
            onAddWater={addWater}
            onToggleMeal={togglePlanMeal}
            onLogOffPlan={() => setPlanView(false)}
            onRemoveOffPlan={removeMeal}
            onOpenLog={() => setPlanView(false)}
            onManage={onManagePlan}
            onOpenInsights={() => setTab("insights")}
          />
        ) : (
        <FuelCard
          meals={meals[selected]}
          allMeals={meals}
          today={today}
          isToday={selected === today}
          targets={resolvedTargets}
          proteinAlerts={proteinAlerts}
          onSetProteinAlerts={setProteinAlerts}
          apiKey={apiKey}
          model={model}
          restMode={agenda.isRest}
          favorites={favMeals}
          water={water[selected] || 0}
          waterTarget={waterTarget}
          onAddWater={addWater}
          supps={supps}
          suppTaken={suppLog[selected] || []}
          onAddSupp={addSupp}
          onRemoveSupp={removeSupp}
          onToggleSupp={toggleSupp}
          compose={fuelCompose}
          setCompose={setFuelCompose}
          onAddMeal={addMeal}
          onRemoveMeal={removeMeal}
          onEditMeal={editMeal}
          onRelogMeal={relogMeal}
          onLogFavorite={logFavorite}
          onSaveFavorite={saveFavorite}
          onRemoveFavorite={removeFavorite}
          onOpenInsights={() => setTab("insights")}
          onCopyDay={() => setShowCopyMeals(true)}
        />
        )}
      </>
      )}

      {showPlanModal && (
        <MealPlanModal
          apiKey={apiKey}
          model={model}
          today={today}
          targets={resolvedTargets}
          bodyweight={bodyweight}
          onSave={savePlanFromImport}
          onClose={() => setShowPlanModal(false)}
        />
      )}

      {showCopyMeals && (
        <CopyMealsModal
          sourceKey={selected}
          allMeals={meals}
          today={today}
          onSubmit={copyMealsToDay}
          onClose={() => setShowCopyMeals(false)}
        />
      )}

      {/* ============ INSIGHTS ============ */}
      {tab === "insights" && (
        <Suspense fallback={<div style={{ padding: "40px 0", textAlign: "center", color: "var(--text-mute)", fontSize: 13 }}>Loading insights…</div>}>
          <InsightsView
            meals={meals}
            weights={weights}
            logs={logs}
            targets={targets}
            today={today}
            who={person.name}
            apiKey={apiKey}
            model={model}
            theme={theme}
            onSetTargets={persistTargets}
            onOpenPhotos={() => setShowPhotos(true)}
            onOpenWeekly={() => setShowWeekly(true)}
            onWeigh={setWeight}
            weighDue={weighDue}
            water={water}
            waterTarget={waterTarget}
          />
        </Suspense>
      )}

      {openEx && (
        <ExerciseModal
          key={`${openEx.blockName}::${openEx.ex.n}`}
          ex={openEx.ex}
          blockName={openEx.blockName}
          circuit={!!openEx.circuit}
          autoCircuit={!!openEx.auto}
          timerKey={cardioTimerKey(openEx.blockName, [openEx.ex.n])}
          isDone={isDone(openEx.blockName, openEx.ex.n)}
          todaySession={sessionOn(openEx.ex.n, selected)}
          lastSession={lastSession(openEx.ex.n)}
          pr={isPR(openEx.ex.n, selected)}
          origName={openEx.ex._orig || openEx.ex.n}
          subbed={!!openEx.ex._sub}
          onSwap={(rep) => { swapExercise(openEx.ex._orig || openEx.ex.n, rep); setOpenEx(null); }}
          video={EX_VIDEO[openEx.ex.n]}
          rest={rest}
          restPref={restPrefs[openEx.ex.n]}
          onSetRestPref={(secs) => setRestPref(openEx.ex.n, secs)}
          onCloseRest={() => setRest(null)}
          wxKey={wxKey}
          onLogSet={logSet}
          onStartRest={startRest}
          onOpenVideo={(e) => setVideo({ video: EX_VIDEO[e.n], name: e.n })}
          onMarkDone={markDone}
          onRemoveLastSet={removeLastSet}
          onUnmarkDone={unmarkDone}
          onComplete={completeAndAdvance}
          onClose={() => setOpenEx(null)}
        />
      )}
      {showMuscleTarget && (
        <MuscleTargetModal
          onPickExercise={(ex) => { addExtra(ex); setShowMuscleTarget(false); setOpenEx({ blockName: "Added", ex }); }}
          onClose={() => setShowMuscleTarget(false)}
        />
      )}
      {showWeekly && (
        <WeeklySummaryModal
          summary={{ ...lastWeek, ...weeklyExtra }}
          who={person.name}
          onAddPhoto={() => { dismissWeekly(); setShowPhotos(true); }}
          onClose={dismissWeekly}
        />
      )}
      {video && <VideoModal video={video.video} name={video.name} onClose={() => setVideo(null)} />}
      {showHistory && (
        <Suspense fallback={null}>
          <HistoryModal
            logs={logs}
            exercises={loggedExercises}
            who={person.name}
            theme={theme}
            onClose={() => setShowHistory(false)}
            onExport={exportCSV}
          />
        </Suspense>
      )}
      {showSettings && (
        <SettingsModal
          plan={plan}
          me={me}
          apiKey={apiKey}
          model={model}
          wxKey={wxKey}
          onSetWxKey={onSetWxKey}
          onSetApiKey={onSetApiKey}
          onSetModel={onSetModel}
          onSwitchPerson={onSwitchPerson}
          onExportBackup={exportBackup}
          onExportMealsCSV={exportMealsCSV}
          backupBusy={backupBusy}
          lastBackup={lastBackup}
          tuneTraining={tuneTraining}
          onSetTuneTraining={setTuneTraining}
          goalLabel={resolvedTargets.goal.label}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showPhotos && (
        <PhotosModal
          photos={photos}
          onAdd={addPhoto}
          onRemove={removePhoto}
          onClose={() => setShowPhotos(false)}
        />
      )}

      {/* The sticky bottom bar — but when the exercise modal is showing this
          rest inline, don't also float it behind the modal. */}
      {rest && !(openEx && rest.label === openEx.ex.n) && (
        <RestTimer
          key={rest.id}
          seconds={rest.secs}
          label={rest.label}
          onSetDuration={(secs) => setRestPref(rest.label, secs)}
          onClose={() => setRest(null)}
        />
      )}

      {/* the coach — a floating button on every tab, so it's never buried on the
          Insights screen. Lifts above the rest timer when it's showing. */}
      <button
        onClick={() => setShowCoach(true)}
        aria-label="Talk to your coach"
        title="Talk to your coach"
        style={{
          position: "fixed", zIndex: 55,
          right: "calc(16px + env(safe-area-inset-right))",
          bottom: rest ? "calc(150px + env(safe-area-inset-bottom))" : "calc(80px + env(safe-area-inset-bottom))",
          width: 54, height: 54, borderRadius: "50%",
          background: ACCENT, color: "#0B1020", border: "none", cursor: "pointer",
          display: "grid", placeItems: "center",
          boxShadow: "0 10px 26px -8px rgba(129,140,248,.6)", transition: "bottom .25s ease",
        }}
      >
        <Icon name="person" size={26} />
      </button>

      {showCoach && (
        <Suspense fallback={null}>
          <CoachModal
            apiKey={apiKey}
            model={model}
            snapshot={coach.snapshot}
            planCtx={coach.planCtx}
            who={person.name}
            onClose={() => setShowCoach(false)}
          />
        </Suspense>
      )}

      {/* new-PR toast — a quiet flag when a set beats your best 1RM (no confetti;
          confetti is saved for finishing the whole day) */}
      {prFlash && (
        <div
          onClick={() => setPrFlash(null)}
          style={{
            position: "fixed", left: "50%", transform: "translateX(-50%)", zIndex: 90,
            bottom: "calc(150px + env(safe-area-inset-bottom))", maxWidth: "calc(100% - 32px)",
            display: "inline-flex", alignItems: "center", gap: 9,
            background: "rgba(224,180,74,.16)", border: "1px solid rgba(224,180,74,.6)", color: "#E0B44A",
            borderRadius: 999, padding: "10px 16px", fontSize: 13.5, fontWeight: 700, cursor: "pointer",
            boxShadow: "0 10px 28px -8px rgba(224,180,74,.55)", backdropFilter: "blur(10px)",
            WebkitBackdropFilter: "blur(10px)", animation: "pop .3s ease",
          }}
        >
          <Icon name="star" size={16} filled />
          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            New PR · {prFlash.ex} — {prFlash.e1rm} lb 1RM
          </span>
        </div>
      )}

      <TabBar tab={tab} setTab={setTab} />
      <Confetti trigger={celebrate} />
      <FireBorder trigger={prFire} />
    </Shell>
  );
}

// ---- what your partner is doing today -------------------------------
// ---- settings ---------------------------------------------------------
function SettingsModal({ plan, me, apiKey, model, wxKey, onSetWxKey, onSetApiKey, onSetModel, onSwitchPerson, onExportBackup, onExportMealsCSV, backupBusy, lastBackup, tuneTraining, onSetTuneTraining, goalLabel, onClose }) {
  const [copied, setCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [keyDraft, setKeyDraft] = useState(apiKey);
  const [showKey, setShowKey] = useState(false);
  const [wxDraft, setWxDraft] = useState(wxKey);
  const [showWx, setShowWx] = useState(false);
  const [pre, setPre] = useState(null); // { done, total, ok, stop? } while loading
  const code = encodePlan(plan);

  const runPreload = () => {
    if (pre) return;
    const total = allGifIds().length;
    setPre({ done: 0, total, ok: 0 });
    preloadGifs(wxKey, (done, t, ok, stop) => setPre({ done, total: t, ok, stop }))
      .then((ok) => setPre({ done: total, total, ok, finished: true }))
      .catch(() => setPre(null));
  };

  const keySaved = keyDraft === apiKey && !!apiKey;
  const wxSaved = wxDraft === wxKey && !!wxKey;

  return (
    <div style={S.modalWrap} onClick={onClose}>
      <div
        style={{ ...S.modalCard, maxWidth: 420, textAlign: "left", maxHeight: "88vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ ...S.modalTitle, marginBottom: 14 }}>
          Settings
        </div>

        <label style={S.label}>This phone belongs to</label>
        <div style={{ ...S.segRow, marginBottom: 18 }}>
          {plan.people.map((p) => (
            <button
              key={p.id}
              style={{ ...S.seg, ...(p.id === me ? S.segActive : {}) }}
              onClick={() => onSwitchPerson(p.id)}
            >
              {p.name}
            </button>
          ))}
        </div>

        <label style={S.label}>Rotation</label>
        <div style={{ fontSize: 13, color: "var(--text-mute)", marginBottom: 4 }}>
          {plan.rotation.map((id) => WORKOUT_SHORTS[id]).join(" → ")}
        </div>
        <div style={{ ...S.note, marginTop: 0, marginBottom: 18 }}>
          Ordered so a hard leg day never follows a hard run. You each take the next one
          on each of your training days, so you both get the whole program.
        </div>

        <label style={S.label}>Plan code</label>
        <textarea readOnly value={code} style={{ ...S.codeBox, minHeight: 64 }} onFocus={(e) => e.target.select()} />
        <button
          style={{ ...S.btnGhost, width: "100%", marginTop: 8 }}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? "✓ Copied" : "Copy plan code"}
        </button>
        <div style={S.note}>
          Both phones must hold this same code — that's what keeps your two calendars in
          agreement without a server. It contains no personal data and no API key.
        </div>

        {/* ---- the API key ---- */}
        <label style={{ ...S.label, marginTop: 22 }}>Anthropic API key</label>
        <div style={{ display: "flex", gap: 7 }}>
          <input
            type={showKey ? "text" : "password"}
            style={{ ...S.textInput, flex: 1, fontFamily: "ui-monospace, monospace", fontSize: 13 }}
            placeholder="sk-ant-…"
            value={keyDraft}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setKeyDraft(e.target.value.trim())}
          />
          <button style={{ ...S.btnGhost, padding: "10px 12px", fontSize: 12 }} onClick={() => setShowKey(!showKey)}>
            {showKey ? "Hide" : "Show"}
          </button>
        </div>
        <button
          style={{ ...S.btnGhost, width: "100%", marginTop: 8, ...(keySaved ? { color: ACCENT, border: `1px solid ${ACCENT}` } : {}) }}
          onClick={() => onSetApiKey(keyDraft)}
        >
          {keySaved
            ? "✓ Key saved on this phone"
            : keyDraft
              ? "Save key"
              : apiKey
                ? "Remove key"
                : "Save key"}
        </button>

        {/* Say the quiet part out loud. The user is the only one who can weigh
            this trade-off, and they can't weigh it if the app doesn't tell them. */}
        <div style={S.note}>
          Used for meal photos and the coach read-out. IRONCLAD has no server, so the key lives
          in <b>this phone's storage</b> — never in the app bundle, never in the plan code, never
          sent anywhere but Anthropic. It's your key and your spend, but anyone holding your
          unlocked phone could read it. Get one at console.anthropic.com. Everything else in the
          app — the workouts, the logs, manual meal entry, all the maths on the Insights screen —
          works with no key at all.
        </div>

        {/* ---- the WorkoutX key (animated exercise demos) ---- */}
        <label style={{ ...S.label, marginTop: 22 }}>WorkoutX key · exercise animations</label>
        <div style={{ display: "flex", gap: 7 }}>
          <input
            type={showWx ? "text" : "password"}
            style={{ ...S.textInput, flex: 1, fontFamily: "ui-monospace, monospace", fontSize: 13 }}
            placeholder="wx_…"
            value={wxDraft}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setWxDraft(e.target.value.trim())}
          />
          <button style={{ ...S.btnGhost, padding: "10px 12px", fontSize: 12 }} onClick={() => setShowWx(!showWx)}>
            {showWx ? "Hide" : "Show"}
          </button>
        </div>
        <button
          style={{ ...S.btnGhost, width: "100%", marginTop: 8, ...(wxSaved ? { color: ACCENT, border: `1px solid ${ACCENT}` } : {}) }}
          onClick={() => onSetWxKey(wxDraft)}
        >
          {wxSaved ? "✓ Key saved on this phone" : wxDraft ? "Save key" : wxKey ? "Remove key" : "Save key"}
        </button>
        <div style={S.note}>
          Turns the movement picture in each exercise into the <b>real animated demo</b>. The free
          plan is <b>500 requests for the lifetime of the key</b> — it never resets — so each
          animation is fetched <b>once</b> and then kept on this phone forever, including offline.
          Your whole program is about 55 of them. Without a key (or once the quota is gone) you
          simply get the photo instead — nothing else changes. Get one at workoutxapp.com.
        </div>

        {/* Fill the whole list at once instead of one-tap-at-a-time. */}
        <button
          style={{ ...S.btnGhost, width: "100%", marginTop: 10, ...(pre && !pre.finished ? { opacity: 0.7 } : {}) }}
          disabled={!wxKey || (pre && !pre.finished)}
          onClick={runPreload}
        >
          {pre
            ? pre.finished
              ? `✓ ${pre.ok} animations ready`
              : pre.stop === "rate"
                ? `Paused at ${pre.done}/${pre.total} — rate limit, try again in a minute`
                : `Loading animations… ${pre.done}/${pre.total}`
            : wxKey
              ? "Load all animations now"
              : "Add a key first to load animations"}
        </button>
        <div style={S.note}>
          Optional. Pulls every animation into this phone in one pass (~2 minutes, spends about 55
          of your requests once) so the whole workout list is animated straight away, even offline.
          Skip it and each one just loads the first time you open that exercise.
        </div>

        <label style={{ ...S.label, marginTop: 18 }}>Model</label>
        <div style={S.segRow}>
          {Object.entries(MODELS).map(([id, m]) => (
            <button
              key={id}
              style={{ ...S.seg, ...(model === id ? S.segActive : {}), fontSize: 12 }}
              onClick={() => onSetModel(id)}
            >
              {m.label.split(" — ")[0]}
              <div style={{ fontSize: 10, color: "var(--text-dim)", fontWeight: 400, marginTop: 2 }}>{m.cost}</div>
            </button>
          ))}
        </div>
        <div style={S.note}>
          Portion size is the hardest part of reading a plate, and it's where the cheaper model
          gives up the most. Given the estimate is already ±20–30%, Opus is the one worth paying for.
        </div>

        {/* Goal-based training tuning — same movements & rotation, goal bends the
            sets/reps. A device preference, on by default. */}
        <label style={{ ...S.label, marginTop: 22 }}>Training</label>
        <button
          onClick={() => onSetTuneTraining(!tuneTraining)}
          role="switch"
          aria-checked={tuneTraining}
          style={{
            width: "100%", display: "flex", alignItems: "center", gap: 12, textAlign: "left",
            background: "var(--surface-2)", border: "1px solid var(--border-hi)", borderRadius: 12,
            padding: "12px 14px", cursor: "pointer", fontFamily: "inherit", color: "inherit",
          }}
        >
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: "block", fontSize: 14, fontWeight: 600, color: "var(--text)" }}>Match training to my goal</span>
            <span style={{ display: "block", fontSize: 12, color: "var(--text-dim)", marginTop: 3, lineHeight: 1.45 }}>
              Same movements and schedule — your {String(goalLabel || "goal").toLowerCase()} goal shifts the sets and reps (rest follows). Off means the goal is nutrition-only.
            </span>
          </span>
          <span style={{ flex: "0 0 auto", width: 44, height: 26, borderRadius: 999, padding: 3, background: tuneTraining ? ACCENT : "var(--border-hi)", transition: "background .2s ease" }}>
            <span style={{ display: "block", width: 20, height: 20, borderRadius: "50%", background: "#fff", transform: tuneTraining ? "translateX(18px)" : "translateX(0)", transition: "transform .2s ease" }} />
          </span>
        </button>

        {/* Backup — the only way back from a cleared phone, since nothing is
            stored off-device. Restore lives on the first-run setup screen. */}
        <label style={{ ...S.label, marginTop: 22 }}>Back up your data</label>
        <button
          style={{ ...S.btnGhost, width: "100%", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7 }}
          onClick={onExportBackup}
          disabled={backupBusy}
        >
          <Icon name="download" size={15} /> {backupBusy ? "Saving…" : "Export a backup to this phone"}
        </button>
        <div style={S.note}>
          Saves everything on this phone — plan, logs, meals, weigh-ins, saved meals and photos — to a
          file you keep. If this phone ever gets wiped, load that file on the setup screen to get it all
          back. {lastBackup ? `Last export ${new Date(lastBackup).toLocaleDateString()}.` : "Not backed up yet."}
        </div>

        <button
          style={{ ...S.btnGhost, width: "100%", marginTop: 10, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7 }}
          onClick={onExportMealsCSV}
        >
          <Icon name="chart" size={15} /> Export meals to a spreadsheet (CSV)
        </button>
        <div style={S.note}>
          Just your meals, one row each, for a spreadsheet. Workout sets have their own CSV on the
          Progress screen; a full backup (above) is the one that can restore the app.
        </div>

        <button
          style={{
            ...S.btnGhost, width: "100%", marginTop: 18,
            border: `1px solid ${confirmReset ? "#5a2a2a" : "var(--border-hi)"}`,
            color: confirmReset ? "#ff7a7a" : "var(--text-mute)",
          }}
          onClick={() => {
            if (!confirmReset) { setConfirmReset(true); return; }
            resetEverything();
            window.location.reload();
          }}
        >
          {confirmReset ? "Tap again to erase everything on this phone" : "Start over"}
        </button>

        <button style={{ ...S.btnAccent, width: "100%", marginTop: 10 }} onClick={onClose}>
          Done
        </button>

        {/* which build this phone is running — so "is my update live?" has an
            answer you can read at a glance. */}
        <div style={{ textAlign: "center", marginTop: 16, fontSize: 11, color: "var(--text-faint)", letterSpacing: 0.3 }}>
          IRONCLAD {buildLabel()}
        </div>
      </div>
    </div>
  );
}
