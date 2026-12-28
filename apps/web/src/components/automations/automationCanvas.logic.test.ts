import {
  type AutomationGraph,
  type AutomationStep,
  type AutomationTryResult,
  type AutomationTryStep,
  isAutomationReferencePart,
} from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import {
  canvasTree,
  forRealPaths,
  freshStepId,
  insertStep,
  refusalsTold,
  removeStep,
  sameGraph,
  takenWith,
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

const prompt: AutomationStep = { id: "send", title: "", type: "prompt", prompt: "Hi" };
const filter: AutomationStep = { id: "if", title: "", type: "condition", rules: [] };
const filtered = (yes: ReadonlyArray<string>, no: ReadonlyArray<string>): AutomationGraph => ({
  trigger: { type: "manual" },
  steps: [filter, ...[...yes, ...no].map((id) => (id === "send" ? prompt : tell(id)))],
  links: [
    { from: "trigger", to: "if" },
    ...(
      [
        ["yes", yes],
        ["no", no],
      ] as const
    ).flatMap(([branch, path]) =>
      path.map((to, at) =>
        at === 0 ? { from: "if", to, branch } : { from: path[at - 1] ?? "", to },
      ),
    ),
  ],
});

it.each([
  { on: "yes", graph: filtered(["send"], []), left: ["send"], gone: [] },
  { on: "no", graph: filtered([], ["send"]), left: ["send"], gone: [] },
  {
    on: "yes, with steps on both",
    graph: filtered(["before", "send"], ["other", "last"]),
    left: ["before", "send"],
    gone: ["other", "last"],
  },
  {
    on: "no, with steps on both",
    graph: filtered(["other", "last"], ["before", "send", "after"]),
    left: ["before", "send", "after"],
    gone: ["other", "last"],
  },
])("keeps what a task sends when its condition goes, on $on", ({ graph, left, gone }) => {
  const next = removeStep(graph, "if");
  expect(next.steps.map((step) => step.id)).toEqual(left);
  expect(next.links).toEqual(
    left.map((to, at) => ({ from: at === 0 ? "trigger" : left[at - 1], to })),
  );
  expect(takenWith(graph, "if").map((step) => step.id)).toEqual(gone);
});

it("keeps what a task sends when both paths of its condition lead there", () => {
  const both = filtered(["one", "send"], ["other"]);
  const next = removeStep({ ...both, links: [...both.links, { from: "other", to: "send" }] }, "if");
  expect(next.steps.map((step) => step.id)).toEqual(["one", "send"]);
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

it("leaves no write of the graph untold, wherever the try stops being sure", () => {
  const at = (id: string, extra: object) => ({ id, title: "", ...extra }) as AutomationStep;
  const from = (step: string, ...path: Array<string>) => [{ ref: { step, path } }];
  const rule = (left: ReturnType<typeof from>) => ({ type: "condition", rules: [{ left }] });
  const steps = [
    at("flow", { type: "workflow" }),
    at("rule", rule(from("flow", "value"))),
    at("wait", { type: "wait" }),
    at("look", { type: "issue", action: "read" }),
    at("ok", { type: "approval", question: [] }),
    at("tell", { type: "notify", message: [] }),
    at("file", { type: "issue", action: "create" }),
    at("bot", { type: "bot", bot: "hugo" }),
  ];
  const links: AutomationGraph["links"] = [
    { from: "trigger", to: "flow" },
    { from: "flow", to: "rule" },
    { from: "rule", to: "wait", branch: "yes" },
    { from: "wait", to: "look" },
    { from: "look", to: "ok" },
    { from: "ok", to: "tell", branch: "yes" },
    { from: "ok", to: "file", branch: "no" },
    { from: "rule", to: "bot", branch: "no" },
    { from: "file", to: "bot" },
  ];
  const toldWith = (...tried: AutomationTryResult["steps"]) =>
    forRealPaths({ trigger: { type: "manual" }, steps, links }, { on: null, steps: tried }).map(
      ({ sure, doubt, maybe }) => ({
        sure: sure.map((each) => each.step.id),
        doubt,
        maybe: maybe.map((each) => each.id).toSorted(),
      }),
    );
  const flow = { step: "flow", outcome: "skipped" } as const;
  const all = ["bot", "file", "ok", "tell"];
  expect(toldWith(flow, { step: "rule", outcome: "skipped", needs: "flow" })).toEqual([
    { sure: ["flow"], doubt: { step: "flow", by: "does" }, maybe: all },
  ]);
  // Too many ways: what the try did not go through is told as such.
  expect(toldWith({ step: "flow", outcome: "skipped", needs: "flow" })).toEqual([
    { sure: [], doubt: { step: "flow", by: "untold" }, maybe: [...all, "flow"].toSorted() },
  ]);
  // Its refusal was not shown: what it leads to is told too.
  expect(toldWith({ step: "ok", outcome: "held", branch: "yes" })).toEqual([
    { sure: ["ok"], doubt: null, maybe: [] },
    { sure: [], doubt: { step: "ok", by: "untold" }, maybe: ["bot", "file"] },
  ]);
});

it("tells a refusal met on two ways with what led to each", () => {
  const ask = (id: string): AutomationStep => ({ id, title: "", type: "approval", question: [] });
  const tell = (id: string): AutomationStep => ({ id, title: "", type: "notify", message: [] });
  const held = (step: string) => ({ step, outcome: "held" as const });
  const paths = forRealPaths(
    {
      trigger: { type: "manual" },
      steps: [ask("first"), ask("second"), tell("here"), tell("there")],
      links: [],
    },
    {
      on: null,
      steps: [held("first"), held("second")],
      refusals: [
        { step: "first", after: [], steps: [held("second")] },
        { step: "second", after: ["first"], steps: [held("here")] },
        { step: "second", after: [], steps: [held("there")] },
      ],
    },
  );
  expect(
    paths.map(({ refused, after, sure }) => [refused, after, sure.map((each) => each.step.id)]),
  ).toEqual([
    [null, [], ["first", "second"]],
    ["first", [], ["second"]],
    ["second", ["first"], ["here"]],
    ["second", [], ["there"]],
  ]);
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

const made = (id: string, extra: object) => ({ id, title: "", ...extra }) as AutomationStep;
const makes = {
  ask: (id: string) => made(id, { type: "approval", question: [] }),
  bot: (id: string) => made(id, { type: "bot", bot: "hugo" }),
  look: (id: string) => made(id, { type: "issue", action: "read" }),
  say: (id: string) => made(id, { type: "issue", action: "comment", body: [] }),
  /** Goes by what a bot answers. */
  rule: (id: string, bot: string) =>
    made(id, {
      type: "condition",
      rules: [{ left: [{ ref: { step: bot, path: ["answers", "ok"] } }] }],
    }),
};
const linksOf = (...written: ReadonlyArray<string>): AutomationGraph["links"] =>
  written.map((each) => {
    const [from = "", to = ""] = each.split(">");
    const [id = "", branch] = from.split(".");
    return { from: id, to, ...(branch === "yes" || branch === "no" ? { branch } : {}) };
  });
const graphOf = (
  steps: ReadonlyArray<AutomationStep>,
  links: AutomationGraph["links"],
): AutomationGraph => ({ trigger: { type: "issueOpened", project: "p" }, steps, links });
/** The bot whose answer a condition goes by. */
const botOf = (step: AutomationStep) => {
  const part = step.type === "condition" ? step.rules[0]?.left[0] : undefined;
  return isAutomationReferencePart(part) ? part.ref.step : "";
};
const nextOf = ({ links }: AutomationGraph, from: string, branch?: "yes" | "no") =>
  links.find((link) => link.from === from && link.branch === branch)?.to;

/** A try of `graph` as its server gives it: a refusal that leads to the same is shown once. */
const tryOf = (graph: AutomationGraph): AutomationTryResult => {
  const refusals: Array<NonNullable<AutomationTryResult["refusals"]>[number]> = [];
  const shown = new Set<string>();
  const walk = (from: string | undefined, bots: ReadonlySet<string>, after: Array<string>) => {
    const steps: Array<AutomationTryStep> = [];
    const met = new Set(bots);
    for (let at = from; at !== undefined;) {
      const step = graph.steps.find((each) => each.id === at)!;
      if (step.type === "condition") {
        const bot = botOf(step);
        if (met.has(bot)) return [...steps, { step: at, outcome: "skipped" as const, needs: bot }];
        steps.push({ step: at, outcome: "decided", branch: "no" });
        at = nextOf(graph, at, "no");
        continue;
      }
      if (step.type === "bot") met.add(at);
      const isRead = "action" in step && step.action === "read";
      steps.push({ step: at, outcome: step.type === "bot" ? "skipped" : isRead ? "read" : "held" });
      const refused = step.type === "approval" ? nextOf(graph, at, "no") : undefined;
      if (refused !== undefined && !shown.has(at)) {
        shown.add(at);
        const place = refusals.push({ step: at, after, steps: [] }) - 1;
        refusals[place] = { step: at, after, steps: walk(refused, met, [...after, at]) };
      }
      at = nextOf(graph, at, step.type === "approval" ? "yes" : undefined);
    }
    return steps;
  };
  const steps = walk(nextOf(graph, "trigger"), new Set(), []);
  return { on: null, steps, refusals };
};

/** What is told of a run for real, as its window puts it. */
const toldOf = (graph: AutomationGraph) => {
  const [approved, ...refusals] = forRealPaths(graph, tryOf(graph)).map((path) => ({
    ...path,
    lines: [...path.sure.map(({ step }) => step.id), ...path.maybe.map(({ id }) => `maybe ${id}`)],
  }));
  return [approved!, ...refusalsTold(refusals)];
};
const windowOf = (graph: AutomationGraph) =>
  toldOf(graph).map(({ refused, after, lines }) => [refused, after, lines]);

it("tells what a refusal writes on a way the try did not show it on", () => {
  const graph = graphOf(
    [makes.ask("A"), makes.bot("bot"), makes.look("look"), makes.ask("B"), makes.say("say")],
    linksOf("trigger>A", "A.yes>B", "A.no>bot", "bot>look", "look>B", "B.no>say"),
  );
  expect(windowOf(graph)).toEqual([
    [null, [], ["A", "B"]],
    ["A", [], ["bot", "maybe B", "maybe say"]],
    ["B", [], ["say"]],
  ]);
});

it("does not say a refusal writes nothing when a bot met on one way decides", () => {
  const graph = graphOf(
    [makes.ask("A"), makes.bot("bot"), makes.ask("B"), makes.rule("rule", "bot"), makes.say("say")],
    linksOf("trigger>A", "A.yes>bot", "bot>B", "A.no>B", "B.no>rule", "rule.yes>say"),
  );
  expect(windowOf(graph)).toEqual([
    [null, [], ["A", "bot", "B"]],
    ["A", [], ["B"]],
    ["B", ["A"], ["rule"]],
    ["B", [], ["maybe say"]],
  ]);
});

/** The same draws each time. */
const drawsFrom = (seed: number) => {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
};

it("leaves no write of a run untold, and none told for sure that it does not do", () => {
  const draw = drawsFrom(7);
  const drawn = (most: number) => Math.floor(draw() * most);
  for (let count = 0; count < 400; count++) {
    const steps: Array<AutomationStep> = [makes.ask("s0")];
    const size = 4 + drawn(5);
    while (steps.length < size) {
      const id = `s${steps.length}`;
      const bots = steps.filter((step) => step.type === "bot");
      const bot = bots[drawn(bots.length)];
      const kinds = [makes.ask, makes.ask, makes.say, makes.look, makes.bot] as const;
      steps.push(bot !== undefined && draw() < 0.2 ? makes.rule(id, bot.id) : kinds[drawn(5)]!(id));
    }
    const links = steps.flatMap((step, at) =>
      (step.type === "approval" || step.type === "condition" ? [".yes", ".no"] : [""]).flatMap(
        (branch) =>
          at + 1 < size && draw() < 0.92
            ? linksOf(`${step.id}${branch}>s${at + 1 + drawn(Math.min(3, size - at - 1))}`)
            : [],
      ),
    );
    const graph = graphOf(steps, [...linksOf("trigger>s0"), ...links]);
    const told = toldOf(graph);
    for (let run = 0; run < 12; run++) {
      const refused: Array<string> = [];
      let did: Array<string> = [];
      const answers = new Map<string, boolean>();
      const check = (isLast: boolean) => {
        const pathAfter = (refusals: ReadonlyArray<string>) => {
          const own = told.filter((each) => each.refused === (refusals.at(-1) ?? null));
          const before = refusals.slice(0, -1).join(" ");
          return (
            own.find(({ after }) => after.join(" ") === before) ??
            own.find(({ after }) => after.length === 0)
          );
        };
        const path = pathAfter(refused);
        // A refusal the try could not come to has no lines of its own: an earlier "maybe" tells it.
        const lines =
          path?.lines ??
          refused
            .flatMap((_, at) => pathAfter(refused.slice(0, at))?.lines ?? [])
            .filter((line) => line.startsWith("maybe "));
        const where = JSON.stringify({ links, steps: steps.map(({ type }) => type), refused, did });
        for (const id of did) {
          expect(
            lines.includes(id) || lines.includes(`maybe ${id}`),
            `${id} untold: ${where}`,
          ).toBe(true);
        }
        if (!isLast) return;
        for (const { step } of path?.sure ?? []) {
          if (step.type === "condition" || ("action" in step && step.action === "read")) continue;
          expect(did, `${step.id} not done: ${where}`).toContain(step.id);
        }
      };
      for (let at: string | undefined = "s0"; at !== undefined;) {
        const step = steps.find((each) => each.id === at)!;
        let branch: "yes" | "no" | undefined;
        if (step.type === "condition") {
          branch = answers.get(botOf(step)) ? "yes" : "no";
        } else if (!("action" in step && step.action === "read")) did.push(at);
        if (step.type === "bot") answers.set(at, draw() < 0.5);
        if (step.type === "approval") {
          branch = draw() < 0.5 ? "yes" : "no";
          if (branch === "no") {
            check(false);
            refused.push(at);
            did = [];
          }
        }
        at = nextOf(graph, at, branch);
      }
      check(true);
    }
  }
});
