import { BADGES, BOUILLE_STATES, type BouilleState } from "@yunoo/client-runtime/bouille/drawing";
import { restingBody } from "@yunoo/client-runtime/bouille/figure";
import { BOT_ACCESSORIES, BOT_COLORS, BOT_SHAPES } from "@yunoo/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { Bouille } from "./Bouille";
import { tellPhone } from "./testing/drawingStubs";

vi.mock("react-native", () => import("./testing/drawingStubs"));
vi.mock("react-native-svg", () => import("./testing/drawingStubs"));
vi.mock("react-native-reanimated", () => import("./testing/drawingStubs"));

beforeEach(() => {
  vi.useFakeTimers();
  tellPhone({ reducedMotion: false, state: "active" });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

type Shown = Partial<Parameters<typeof Bouille>[0]>;

/** A bot on the screen; the engine learns first that motion is allowed. */
const show = async (first: Shown) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const change = (next: Shown) =>
    act(async () =>
      root.render(
        <Bouille color="#38a8f5" accessory="cap" shape="drop" state="idle" size={40} {...next} />,
      ),
    );
  await change(first);
  return { change, close: () => act(async () => root.unmount()) };
};
const pass = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
/** The outline of the body, as drawn right now. */
const outline = () => document.querySelector("path[stroke-width='2.6'], path")!.getAttribute("d");
const at = (state: BouilleState) => restingBody("drop", state).shadow;

it("draws every shape, color, accessory and mood, still or live", async () => {
  const { change, close } = await show({});
  for (const still of [true, false]) {
    for (const [i, shape] of BOT_SHAPES.entries()) {
      for (const [j, accessory] of BOT_ACCESSORIES.entries()) {
        const state = BOUILLE_STATES[(i + j) % BOUILLE_STATES.length]!;
        const color = BOT_COLORS[(i * 2 + j) % BOT_COLORS.length]!;
        await change({ still, shape, accessory, color, state, identity: `${shape} ${accessory}` });
        const drawn = `${shape} ${accessory} ${state} ${still}`;
        expect(outline(), drawn).toBe(restingBody(shape, state).shadow);
        const badges = Object.values(BADGES).filter((fill) =>
          document.querySelector(`circle[fill='${fill}']`),
        );
        expect(badges, drawn).toEqual(state === "idle" ? [] : [BADGES[state]]);
        expect(document.body.innerHTML, drawn).not.toMatch(/NaN|undefined|Infinity/);
      }
    }
  }
  await close();
});

it("bends the body from one mood to the next, then rests in the new pose", async () => {
  const { change, close } = await show({});
  await pass(100);
  await change({ state: "waiting" });
  expect(outline()).toBe(at("idle"));
  await pass(80);
  expect([at("idle"), at("waiting")]).not.toContain(outline());
  await pass(3000);
  expect(outline()).toBe(at("waiting"));
  await close();
});

it("changes pose at once and runs nothing under reduced motion, off screen or in the background", async () => {
  const quiet: Record<string, readonly [Parameters<typeof tellPhone>[0], Shown]> = {
    "reduced motion": [{ reducedMotion: true }, {}],
    "off screen": [{}, { visible: false }],
    background: [{ state: "background" }, {}],
  };
  for (const [why, [told, props]] of Object.entries(quiet)) {
    tellPhone({ reducedMotion: false, state: "active", ...told });
    const { change, close } = await show({ size: 96, ...props });
    for (const state of BOUILLE_STATES) {
      await change({ size: 96, state, ...props });
      expect(outline(), why).toBe(at(state));
      expect(vi.getTimerCount(), why).toBe(0);
    }
    await close();
  }
});

it("stops in the middle of a change when the app leaves the screen", async () => {
  const { change, close } = await show({});
  await pass(100);
  await change({ state: "error" });
  await pass(80);
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  await act(async () => tellPhone({ state: "background" }));
  expect(vi.getTimerCount()).toBe(0);
  await act(async () => tellPhone({ state: "active" }));
  await pass(3000);
  expect(outline()).toBe(at("error"));
  await close();
});

it("stands at rest once a sheet opens over it in the middle of a change", async () => {
  const { change, close } = await show({});
  await pass(100);
  await change({ state: "waiting" });
  await pass(80);
  expect(outline()).not.toBe(at("waiting"));
  await change({ state: "waiting", visible: false });
  expect(outline()).toBe(at("waiting"));
  await close();
});

it("draws the next bot of a recycled row in its mood, without a change of pose", async () => {
  const { change, close } = await show({ identity: "forge", state: "working" });
  await pass(3000);
  await change({ identity: "scout", state: "error" });
  expect(outline()).toBe(at("error"));
  await pass(80);
  expect(outline()).toBe(at("error"));
  await close();
});

it("shrinks the badge of a small face only when asked to", async () => {
  const badge = () =>
    document
      .querySelector(`circle[fill='${BADGES.waiting}']`)!
      .closest("g[transform*='scale(0.72)']");
  for (const still of [true, false]) {
    const { change, close } = await show({ still, state: "waiting", size: 32 });
    expect(badge()).toBeNull();
    await change({ still, state: "waiting", size: 32, smallBadge: true });
    expect(badge()).not.toBeNull();
    // It still takes the room it was given.
    expect(document.querySelector("svg")!.parentElement!.style.width).toBe("32px");
    await close();
  }
});
