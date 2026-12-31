import type { AutomationGraph, AutomationStep } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { canvasTree } from "../../automations/automationCanvas.logic";
import { CARD_HEIGHT, CARD_WIDTH, layoutSteps } from "./stepsLayout";

const notify = (id: string): AutomationStep => ({ id, title: id, type: "notify", message: [] });
const condition = (id: string): AutomationStep => ({
  id,
  title: id,
  type: "condition",
  rules: [],
});
const layoutOf = (steps: AutomationGraph["steps"], links: AutomationGraph["links"], look = false) =>
  layoutSteps(canvasTree({ trigger: { type: "manual" }, steps, links }).root, look);

/** Every step splits the path in two, down to `depth`. */
const splitting = (depth: number) => {
  const steps: Array<AutomationStep> = [];
  const links: Array<AutomationGraph["links"][number]> = [];
  const add = (id: string, left: number) => {
    steps.push(left === 0 ? notify(id) : condition(id));
    if (left === 0) return;
    for (const branch of ["yes", "no"] as const) {
      links.push({ from: id, to: `${id}${branch[0]}`, branch });
      add(`${id}${branch[0]}`, left - 1);
    }
  };
  links.push({ from: "trigger", to: "s" });
  add("s", depth);
  return { steps, links };
};

it("puts no step over another, nor out of its bounds, however the paths split", () => {
  const { links, steps } = splitting(4);
  const { cards, height, width } = layoutOf(steps, links);
  expect(cards).toHaveLength(32);
  for (const [at, card] of cards.entries()) {
    expect(card.x - CARD_WIDTH / 2).toBeGreaterThanOrEqual(0);
    expect(card.x + CARD_WIDTH / 2).toBeLessThanOrEqual(width);
    expect(card.y + CARD_HEIGHT).toBeLessThanOrEqual(height);
    for (const other of cards.slice(at + 1)) {
      const isApart =
        Math.abs(card.x - other.x) >= CARD_WIDTH || Math.abs(card.y - other.y) >= CARD_HEIGHT;
      expect(isApart, `${card.node.id} and ${other.node.id}`).toBe(true);
    }
  }
});

it("offers a step on every link and at every end, and none where it is only looked at", () => {
  const steps = [notify("a"), condition("b"), notify("c")];
  const links = [
    { from: "trigger", to: "a" },
    { from: "a", to: "b" },
    { from: "b", to: "c", branch: "yes" as const },
  ];
  const edited = layoutOf(steps, links);
  expect(edited.adds.map(({ isEnd, place }) => [place.from, place.branch, isEnd])).toEqual([
    ["trigger", undefined, false],
    ["a", undefined, false],
    ["b", "yes", false],
    ["c", undefined, true],
    ["b", "no", true],
  ]);
  expect(edited.words.map(({ place }) => place.branch)).toEqual(["yes", "no"]);
  const looked = layoutOf(steps, links, true);
  expect(looked.adds).toEqual([]);
  // The path with no step still shows that it exists.
  expect(looked.words.map(({ place }) => place.branch)).toEqual(["yes", "no"]);
});

it("says where a path goes on when its step is drawn on another one", () => {
  const { cards, joins } = layoutOf(
    [condition("a"), notify("b")],
    [
      { from: "trigger", to: "a" },
      { from: "a", to: "b", branch: "yes" },
      { from: "a", to: "b", branch: "no" },
    ],
  );
  expect(cards.map(({ node }) => node.id)).toEqual(["trigger", "a", "b"]);
  expect(joins.map(({ place, step }) => [place.branch, step.id])).toEqual([["no", "b"]]);
});
