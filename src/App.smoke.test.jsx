// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { makePlan, mondayOf, dateKey } from "./lib/schedule.js";

// Render smoke test — added 2026-11-29 after the row-swap build shipped a
// white screen: the unit tests covered the schedule math and the production
// build compiled, but nothing ever RENDERED the app with a plan loaded, so
// a ReferenceError in the Trainer component reached both phones. This test
// mounts the real App with a real plan in storage and asserts the training
// view actually appears.
beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});

describe("app render smoke test", () => {
  it("renders the training view (not setup, not blank) when a plan exists", async () => {
    const plan = makePlan({ anchor: mondayOf(dateKey(new Date())), you: "Matt", partner: "Jacque" });
    localStorage.setItem("ironclad:plan", JSON.stringify(plan));
    localStorage.setItem("ironclad:me", "p1");

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<App />); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });

    const text = container.textContent || "";
    expect(text).not.toContain("Set up your rotation");
    expect(text).toContain("This week");
    expect(text.length).toBeGreaterThan(200);
    // No standalone per-person section (Matt's revision, 2026-11-30): the
    // partner's row in the day summary is the toggle, and "You" never is.
    expect(text).not.toContain("Everyone's day");

    // Expanding Jacque's summary row shows her own exercises for the day.
    const btn = [...container.querySelectorAll("[aria-expanded]")].find(
      (b) => b.textContent.includes("Jacque"),
    );
    expect(btn).toBeTruthy();
    await act(async () => { btn.click(); });
    const openText = container.textContent || "";
    expect(openText.length).toBeGreaterThan(text.length);
  });
});
