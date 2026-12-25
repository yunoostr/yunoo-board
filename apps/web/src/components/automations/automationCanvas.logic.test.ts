import type { AutomationGraph, AutomationStep } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import {
  canvasTree,
  firstGuess,
  freshStepId,
  insertStep,
  removeStep,
  sameGraph,
} from "./automationCanvas.logic";

const tell = (id: string): AutomationStep => ({ id, title: "", type: "notify", message: [] });
const ask = (id: string): AutomationStep => ({ id, title: "", type: "approval", question: [] });
const graph: AutomationGraph = {
  trigger: { type: "manual" },
  steps: [ask("ok"), tell("yes"), tell("no"), tell("after")],
  links: [
    { from: "trigger", to: "ok" },
    { from: "ok", to: "yes", branch: "yes" },
    { from: "ok", to: "no", branch: "no" },
    { from: "yes", to: "after" },
  ],
};

it("draws the trigger first, an approval's two paths side by side, and a path's end", () => {
  const { root, loose } = canvasTree(graph);
  const ok = root.paths[0];
  expect(ok?.kind === "step" ? ok.node.paths.map((path) => path.place.branch) : []).toEqual([
    "yes",
    "no",
  ]);
  const no = ok?.kind === "step" ? ok.node.paths[1] : undefined;
  expect(no?.kind === "step" ? no.node.paths[0]?.kind : undefined).toBe("end");
  expect(loose).toEqual([]);
});

it("says a path joins a step drawn elsewhere, and lists the steps nothing leads to", () => {
  const joined = {
    ...graph,
    steps: [...graph.steps, tell("alone")],
    links: [...graph.links, { from: "no", to: "after" }],
  };
  const { root, loose } = canvasTree(joined);
  const ok = root.paths[0];
  const no = ok?.kind === "step" ? ok.node.paths[1] : undefined;
  const end = no?.kind === "step" ? no.node.paths[0] : undefined;
  expect(end?.kind === "joins" ? end.step.id : undefined).toBe("after");
  expect(loose.map((node) => node.id)).toEqual(["alone"]);
});

it("puts a step on a link, and what followed comes after it", () => {
  const next = insertStep(graph, { from: "yes" }, tell("notify"));
  expect(next.links).toContainEqual({ from: "yes", to: "notify" });
  expect(next.links).toContainEqual({ from: "notify", to: "after" });
  expect(next.links).not.toContainEqual({ from: "yes", to: "after" });
});

it("never gives a step the id of one taken out", () => {
  const ids = Array.from({ length: 50 }, () => freshStepId("pullRequest-azure-devops"));
  expect(new Set(ids).size).toBe(50);
  for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
});

it("takes a branching step out with the path only it led to", () => {
  const next = removeStep(graph, "ok");
  expect(next.steps.map((step) => step.id)).toEqual(["yes", "after"]);
  expect(next.links).toEqual([
    { from: "trigger", to: "yes" },
    { from: "yes", to: "after" },
  ]);
});

it("draws a chain nothing leads to once, from its first step", () => {
  const { loose } = canvasTree({
    trigger: { type: "manual" },
    steps: [tell("second"), tell("first")],
    links: [{ from: "first", to: "second" }],
  });
  expect(loose.map((node) => node.id)).toEqual(["first"]);
  expect(loose[0]?.paths[0]?.kind).toBe("step");
});

it("finds two graphs the same whatever the order of their fields", () => {
  const set: AutomationStep = { id: "s", title: "", type: "notify", message: [{ text: "Hi" }] };
  const written: AutomationStep = { message: [{ text: "Hi" }], type: "notify", title: "", id: "s" };
  const one = { trigger: { type: "manual" }, steps: [set], links: [] } satisfies AutomationGraph;
  const other = {
    links: [],
    steps: [written],
    trigger: { type: "manual" },
  } satisfies AutomationGraph;
  expect(sameGraph(one, other)).toBe(true);
  expect(sameGraph(one, { ...other, steps: [{ ...written, title: "Other" }] })).toBe(false);
  expect(sameGraph(null, null)).toBe(true);
  expect(sameGraph(one, null)).toBe(false);
});

it("holds a try for sure until a step uses what a workflow gives, or reads after one", () => {
  const steps: ReadonlyArray<AutomationStep> = [
    { id: "tidy", title: "", type: "workflow", workflow: "tidy" },
    { ...tell("fixed"), type: "notify", message: [{ text: "Hi" }] },
    { id: "read", title: "", type: "issue", action: "read" },
    {
      id: "uses",
      title: "",
      type: "notify",
      message: [{ ref: { step: "tidy", path: ["value"] } }],
    },
  ];
  const guess = (...ids: ReadonlyArray<string>) =>
    firstGuess(
      { trigger: { type: "manual" }, steps, links: [] },
      {
        on: null,
        steps: ids.map((step) => ({ step, outcome: step === "read" ? "read" : "held" })),
      },
    );
  expect(guess("read", "tidy", "fixed")).toBeNull();
  expect(guess("tidy", "fixed", "uses")).toEqual({ at: 2, step: "tidy", by: "does" });
  expect(guess("tidy", "read", "fixed")).toEqual({ at: 1, step: "tidy", by: "does" });
  // Nothing comes after the read: there is nothing to doubt.
  expect(guess("tidy", "read")).toBeNull();
});
