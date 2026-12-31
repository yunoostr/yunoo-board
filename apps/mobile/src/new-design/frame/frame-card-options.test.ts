import { expect, it } from "vite-plus/test";

import { frameCardOptions } from "./frame-card-options";

const page = { canvas: "#fff", guarded: false };

it("draws every card on the one background", () => {
  expect(frameCardOptions({ contentStyle: { backgroundColor: "red" } }, page).contentStyle).toEqual(
    { backgroundColor: "#fff" },
  );
});

it("slides in the lists the current design swaps in place, and leaves other animations alone", () => {
  expect(frameCardOptions({ animation: "none" }, page).animation).toBe("default");
  expect(frameCardOptions({ animation: "fade" }, page).animation).toBe("fade");
  expect(frameCardOptions({}, page)).not.toHaveProperty("animation");
});

it("keeps the swipe of a page that guards a draft, so it asks as the back button does", () => {
  // `AppBar` turns the gesture off for a guarded page in the current design.
  const options = { gestureEnabled: false };
  expect(frameCardOptions(options, { ...page, guarded: true }).gestureEnabled).toBe(true);
  expect(frameCardOptions(options, page).gestureEnabled).toBe(false);
});
