import type { AutomationGraph, AutomationStep } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import {
  canvasTree,
  forRealPaths,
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

it("holds a try for sure until a step goes by what is only known on that run", () => {
  const refTo = (step: string, ...path: Array<string>) => [{ ref: { step, path } }];
  const step = (id: string, extra: object) => ({ id, title: "", ...extra }) as AutomationStep;
  const steps: ReadonlyArray<AutomationStep> = [
    step("tidy", { type: "workflow", workflow: "tidy" }),
    step("fixed", { type: "notify", message: [{ text: "Hi" }] }),
    step("read", { type: "issue", action: "read" }),
    step("uses", { type: "notify", message: refTo("tidy", "value") }),
    step("quotes", { type: "notify", message: refTo("read", "title") }),
    step("checks", { type: "condition", rules: [{ left: refTo("read", "title"), right: [] }] }),
    step("there", { type: "issue", action: "comment", issue: refTo("read", "url") }),
    step("files", { type: "issue", action: "create", issueTitle: [{ text: "New" }] }),
    step("onNew", { type: "issue", action: "comment", issue: refTo("files", "url") }),
    step("signed", { type: "notify", message: refTo("trigger", "startedBy") }),
    step("ok", { type: "approval", question: [{ text: "Go?" }] }),
    step("way", { type: "condition", rules: [{ left: refTo("ok", "approved"), right: [] }] }),
    step("who", { type: "notify", message: refTo("ok", "answered") }),
  ];
  const outcome = { read: "read", checks: "decided", way: "decided" } as const;
  const tried = (step: string) => ({
    step,
    outcome: step in outcome ? outcome[step as keyof typeof outcome] : ("held" as const),
  });
  const pathOf = (...ids: ReadonlyArray<string>) => {
    const [path] = forRealPaths(
      { trigger: { type: "manual" }, steps, links: [] },
      { on: null, steps: ids.map(tried) },
    );
    return {
      sure: path?.sure.map((each) =>
        each.textBy === undefined ? each.step.id : `${each.step.id} by ${each.textBy}`,
      ),
      doubt: path?.doubt,
    };
  };
  expect(pathOf("read", "tidy", "fixed")).toEqual({ sure: ["read", "tidy", "fixed"], doubt: null });
  expect(pathOf("tidy", "fixed", "uses")).toEqual({
    sure: ["tidy", "fixed"],
    doubt: { step: "tidy", by: "does" },
  });
  expect(pathOf("tidy", "read", "fixed")).toEqual({
    sure: ["tidy"],
    doubt: { step: "tidy", by: "does" },
  });
  expect(pathOf("tidy", "read").doubt).toBeNull();
  // Read again on that run: a text can differ; which path is taken, or what is written on, too.
  expect(pathOf("read", "quotes", "fixed")).toEqual({
    sure: ["read", "quotes by read", "fixed"],
    doubt: null,
  });
  expect(pathOf("read", "checks", "fixed").doubt).toEqual({ step: "read", by: "reads" });
  expect(pathOf("read", "there").doubt).toEqual({ step: "read", by: "reads" });
  expect(pathOf("files", "onNew")).toEqual({
    sure: ["files"],
    doubt: { step: "files", by: "does" },
  });
  expect(pathOf("signed").sure).toEqual(["signed by trigger"]);
  expect(pathOf("ok", "way", "fixed").doubt).toBeNull();
  expect(pathOf("ok", "who").doubt).toEqual({ step: "ok", by: "answers" });
});

it("tells each refusal apart, from what led to its approval", () => {
  const ask = (id: string): AutomationStep => ({ id, title: "", type: "approval", question: [] });
  const tell = (id: string, step?: string): AutomationStep => ({
    id,
    title: "",
    type: "notify",
    message: step === undefined ? [] : [{ ref: { step, path: ["title"] } }],
  });
  const read: AutomationStep = { id: "read", title: "", type: "issue", action: "read" };
  const held = (step: string) => ({ step, outcome: "held" as const });
  const paths = forRealPaths(
    {
      trigger: { type: "manual" },
      steps: [read, ask("first"), ask("second"), tell("yes"), tell("no", "read"), tell("never")],
      links: [],
    },
    {
      on: null,
      steps: [{ step: "read", outcome: "read" }, held("first"), held("second"), held("yes")],
      refusals: [
        { step: "first", steps: [held("no")] },
        { step: "second", steps: [held("never")] },
      ],
    },
  );
  expect(
    paths.map(({ refused, sure }) => [refused, sure.map((each) => [each.step.id, each.textBy])]),
  ).toEqual([
    [
      null,
      [
        ["read", undefined],
        ["first", undefined],
        ["second", undefined],
        ["yes", undefined],
      ],
    ],
    ["first", [["no", "read"]]],
    ["second", [["never", undefined]]],
  ]);
});
