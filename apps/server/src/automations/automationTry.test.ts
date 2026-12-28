// A try writes nothing in an app: every step type and every action is tried on a tracker whose
// writes fail the test, and every method of the tracker is known as a read or a write.
import { assert, describe, it } from "@effect/vitest";
import {
  AUTOMATION_ISSUE_ACTIONS,
  AUTOMATION_PULL_REQUEST_ACTIONS,
  AUTOMATION_STEP_TYPES,
  automationProblems,
  type AutomationGraph,
  type AutomationStep,
  type AutomationStepType,
  type AutomationTryStep,
  type AutomationValue,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { readingOnly, WorkflowForge, WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import {
  ISSUE_ACTIONS,
  itemAt,
  PULL_REQUEST_ACTIONS,
  readOf,
  thingOf,
  tryGraph,
  tryItems,
} from "./automationTry.ts";
import { fakeTracker, issueOf, pullRequestOf } from "./testing/fakeTracker.ts";

const READS = {
  issues: [
    "list",
    "sourcePage",
    "listsByCreation",
    "stateNames",
    "labelNames",
    "servicesOf",
    "allServices",
    "read",
    "owns",
  ],
  pullRequests: [
    "list",
    "listPage",
    "sourcePage",
    "notListingByCreation",
    "read",
    "owns",
    "comments",
  ],
};
const WRITES = {
  issues: ["comment", "setState", "update", "create"],
  pullRequests: ["comment", "label", "act"],
};

const text = (value: string) => [{ text: value }];
const FROM_TRIGGER = [{ ref: { step: "trigger", path: ["url"] } }];
const PULL_REQUEST = "https://github.com/acme/web/pull/7";

/** At least one step of each type, and one of each action. */
const SAMPLES: { readonly [Type in AutomationStepType]: ReadonlyArray<AutomationStep> } = {
  condition: [
    {
      id: "s",
      title: "",
      type: "condition",
      rules: [
        {
          left: [{ ref: { step: "trigger", path: ["labels", "name"] } }],
          operator: "contains",
          right: text("bug"),
        },
      ],
    },
  ],
  wait: [{ id: "s", title: "", type: "wait", duration: { amount: 2, unit: "hours" } }],
  notify: [{ id: "s", title: "", type: "notify", message: text("Hello") }],
  approval: [{ id: "s", title: "", type: "approval", question: text("Merge it?") }],
  workflow: [{ id: "s", title: "", type: "workflow", workflow: "deploy", payload: text("{}") }],
  bot: [{ id: "s", title: "", type: "bot", bot: "hugo", brief: text("Study it") }],
  prompt: [{ id: "s", title: "", type: "prompt", prompt: "Write the report", project: "p" }],
  issue: AUTOMATION_ISSUE_ACTIONS.map((action) => ({
    id: "s",
    title: "",
    type: "issue",
    action,
    project: "project-1",
    issue: FROM_TRIGGER,
    body: text("A comment"),
    issueTitle: text("A new issue"),
    state: "Todo",
    priority: "high",
    labels: ["bug"],
    assignee: text("ann"),
  })),
  pullRequest: AUTOMATION_PULL_REQUEST_ACTIONS.map((action) => ({
    id: "s",
    title: "",
    type: "pullRequest",
    action,
    project: "project-1",
    pullRequest: text(PULL_REQUEST),
    body: text("A comment"),
    labels: ["ready"],
    mergeMethod: "squash",
  })),
};

const setUp = () => {
  const fake = fakeTracker();
  fake.issues.push(
    issueOf({
      key: "52",
      createdAt: "2026-12-01T09:00:00.000Z",
      title: "Paid twice",
      labels: ["bug", "payment"],
    }),
  );
  fake.pullRequests.push(pullRequestOf({ number: 7, createdAt: "2026-12-01T09:00:00.000Z" }));
  const wrote: Array<string> = [];
  const refuse = (name: string) => () =>
    Effect.suspend(() => {
      wrote.push(name);
      return Effect.die(new Error(`A try called ${name}.`));
    });
  const { issues, pullRequests } = fake.service;
  const forge = WorkflowForge.of({
    ...fake.service,
    issues: {
      ...issues,
      comment: refuse("issues.comment"),
      setState: refuse("issues.setState"),
      update: refuse("issues.update"),
      create: refuse("issues.create"),
    },
    pullRequests: {
      ...pullRequests,
      comment: refuse("pullRequests.comment"),
      label: refuse("pullRequests.label"),
      act: refuse("pullRequests.act"),
    },
  });
  return { fake, forge, wrote };
};

/** The item a try takes by default: the first that suits. */
const triedOn = (...args: Parameters<typeof tryItems>) =>
  Effect.map(tryItems(...args), ({ items }) => items[0] ?? null);

const graphOf = (step: AutomationStep): AutomationGraph => ({
  trigger: { type: "issueOpened", project: "project-1" },
  steps: [step],
  links: [{ from: "trigger", to: step.id }],
});

const ISSUES = ["60", "61", "98"].map((key) =>
  issueOf({ key, createdAt: "2026-12-20T09:00:00Z", labels: ["a", "b"] }),
);

/** The same numbers from 0 to 1 for the same seed. */
const numbersOf = (seed: number) => {
  let state = seed;
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0;
    const mixed = Math.imul(state ^ (state >>> 12), 0x297a2d39);
    return ((mixed ^ (mixed >>> 15)) >>> 0) / 2 ** 32;
  };
};

/**
 * An automation as someone could draw it, and what its bots answered last: every step uses what the
 * ones before it give, wherever a step takes an info.
 */
const randomAutomation = (seed: number) => {
  const next = numbersOf(seed);
  const pick = <A>(from: readonly [A, ...ReadonlyArray<A>]): A =>
    from[Math.floor(next() * from.length)] ?? from[0];
  const manual = next() < 0.4;
  const steps: Array<AutomationStep> = [];
  const links: Array<AutomationGraph["links"][number]> = [];
  const answered: Record<string, Schema.Json> = {};
  type Info = { readonly ref: { readonly step: string; readonly path: ReadonlyArray<string> } };
  /** What `step` gives, and whether it is the address of an issue. */
  const givenBy = (step: AutomationStep): ReadonlyArray<Info> => {
    const infos = (...paths: ReadonlyArray<string>) =>
      paths.map((path) => ({ ref: { step: step.id, path: path.split(".") } }));
    switch (step.type) {
      case "workflow":
        return infos("value", "outcome");
      case "approval":
        return infos("approved", "answered");
      case "notify":
        return infos("text");
      case "bot":
        return infos("answers.text", "answers.number");
      case "issue":
        return step.action === "read"
          ? infos("title", "labels.name", "url")
          : step.action === "create"
            ? infos("url")
            : step.action === "comment"
              ? infos("commented", "url")
              : [];
      default:
        return [];
    }
  };
  const triggerInfos: ReadonlyArray<Info> = (
    manual ? ["startedBy", "startedAt"] : ["title", "labels.name", "url"]
  ).map((path) => ({ ref: { step: "trigger", path: path.split(".") } }));
  /** Whether only a run says what this info is: what a try reads itself is not one. */
  const isKnownThen = (from: string, path: ReadonlyArray<string>): boolean => {
    const step = steps.find((each) => each.id === from);
    return (
      step?.type === "workflow" ||
      step?.type === "bot" ||
      (step?.type === "approval" && path[0] === "answered") ||
      (step?.type === "issue" && step.action !== "read")
    );
  };
  const grow = (from: string, branch: "yes" | "no" | undefined, before: ReadonlyArray<Info>) => {
    if (steps.length >= 10 || next() < 0.08) return;
    const id = `s${steps.length}`;
    const infos = [...triggerInfos, ...before];
    const info = (among: ReadonlyArray<Info> = infos): Info =>
      among[Math.floor(next() * among.length)] ?? { ref: { step: "trigger", path: ["url"] } };
    const value = (): AutomationValue =>
      next() < 0.3 ? text("fixed") : next() < 0.5 ? [info()] : [{ text: "v " }, info()];
    // Only a run says what these give: an address among them can be any, or none.
    const addresses = before.filter(({ ref }) => isKnownThen(ref.step, ref.path));
    const issue = (): AutomationValue =>
      !manual && next() < 0.3
        ? FROM_TRIGGER
        : addresses.length > 0 && next() < 0.5
          ? [info(addresses)]
          : text(pick(["VEL-60", "VEL-61"]));
    const kind = pick([
      "condition",
      "condition",
      "approval",
      "notify",
      "workflow",
      "bot",
      "create",
      "read",
      "read",
      "comment",
      "setState",
      "replaceAssignees",
    ] as const);
    const onIssue = { id, title: "", type: "issue", project: "project-1" } as const;
    const stepOf = (): AutomationStep => {
      switch (kind) {
        case "condition": {
          const left = info();
          const operator = isKnownThen(left.ref.step, left.ref.path)
            ? pick(["greaterThan", "lessThan", "equals", "contains", "isEmpty"])
            : pick(["equals", "notEquals", "contains", "isNotEmpty"]);
          return {
            id,
            title: "",
            type: "condition",
            rules: [{ left: [left], operator, right: text("5") }],
          };
        }
        case "approval":
          return { id, title: "", type: "approval", question: value() };
        case "notify":
          return { id, title: "", type: "notify", message: value() };
        case "workflow":
          return { id, title: "", type: "workflow", workflow: "w", payload: value() };
        case "bot":
          return {
            id,
            title: "",
            type: "bot",
            bot: "hugo",
            brief: value(),
            answers: [
              { key: "text", label: "Text", kind: "text" },
              { key: "number", label: "Number", kind: "number" },
            ],
          };
        case "create":
          return { ...onIssue, action: "create", issueTitle: value(), body: value() };
        case "read":
          return { ...onIssue, action: "read", issue: issue() };
        case "comment":
          return { ...onIssue, action: "comment", issue: issue(), body: value() };
        case "setState":
          return { ...onIssue, action: "setState", issue: issue(), state: "Todo" };
        case "replaceAssignees":
          return { ...onIssue, action: "replaceAssignees", issue: issue(), assignee: value() };
      }
    };
    const step = stepOf();
    if (step.type === "bot" && next() < 0.6) {
      answered[id] = {
        answers: { text: pick(["a few", "", "7"]), number: pick<Schema.Json>([7, null, "7 or 8"]) },
      };
    }
    steps.push(step);
    links.push({ from, to: id, ...(branch === undefined ? {} : { branch }) });
    const after = [...before, ...givenBy(step)];
    if (step.type === "condition" || step.type === "approval") {
      grow(id, "yes", after);
      grow(id, "no", after);
    } else grow(id, undefined, after);
  };
  grow("trigger", undefined, []);
  const graph: AutomationGraph = {
    trigger: manual ? { type: "manual" } : { type: "issueOpened", project: "project-1" },
    steps,
    links,
  };
  return { graph, answered };
};

describe("a try", () => {
  it("knows every method of the tracker and the git host as a read or a write", () => {
    const { fake } = setUp();
    assert.deepStrictEqual(
      Object.keys(fake.service.issues).toSorted(),
      [...READS.issues, ...WRITES.issues].toSorted(),
    );
    assert.deepStrictEqual(
      Object.keys(fake.service.pullRequests).toSorted(),
      [...READS.pullRequests, ...WRITES.pullRequests].toSorted(),
    );
  });

  it.effect("is given an access that sends no write, and every read", () =>
    Effect.gen(function* () {
      const { forge, wrote } = setUp();
      const reading = readingOnly(forge);
      const on = { project: "project-1", url: PULL_REQUEST };
      const { issues, pullRequests } = reading;
      const writes = {
        "issues.comment": issues.comment(on, "Hello"),
        "issues.setState": issues.setState(on, "Done"),
        "issues.update": issues.update(on, { priority: "high" }),
        "issues.create": issues.create({ project: "project-1", title: "New" }),
        "pullRequests.comment": pullRequests.comment(on, "Hello"),
        "pullRequests.label": pullRequests.label(on, ["ready"]),
        "pullRequests.act": pullRequests.act(on, "merge"),
      };
      assert.deepStrictEqual(
        Object.keys(writes).toSorted(),
        [
          ...WRITES.issues.map((name) => `issues.${name}`),
          ...WRITES.pullRequests.map((name) => `pullRequests.${name}`),
        ].toSorted(),
      );
      for (const write of Object.values(writes)) {
        assert.include((yield* Effect.flip(write)).message, "writes nothing");
      }
      assert.deepStrictEqual(wrote, []);
      const same = (kind: "issues" | "pullRequests") =>
        Object.entries(reading[kind])
          .filter(([name, method]) =>
            Object.entries(forge[kind]).some(([other, own]) => other === name && own === method),
          )
          .map(([name]) => name);
      assert.deepStrictEqual(same("issues").toSorted(), READS.issues.toSorted());
      assert.deepStrictEqual(same("pullRequests").toSorted(), READS.pullRequests.toSorted());
    }),
  );

  it("knows every action as one that reads or one that writes", () => {
    assert.deepStrictEqual(
      Object.keys(ISSUE_ACTIONS).toSorted(),
      [...AUTOMATION_ISSUE_ACTIONS].toSorted(),
    );
    assert.deepStrictEqual(
      Object.keys(PULL_REQUEST_ACTIONS).toSorted(),
      [...AUTOMATION_PULL_REQUEST_ACTIONS].toSorted(),
    );
  });

  it.effect.each(AUTOMATION_STEP_TYPES)("writes nothing for a %s step", (type) =>
    Effect.gen(function* () {
      assert.isAbove(SAMPLES[type].length, 0);
      for (const step of SAMPLES[type]) {
        const { forge, wrote } = setUp();
        const graph = graphOf(step);
        const tried = yield* triedOn(graph.trigger, null).pipe(
          Effect.flatMap((fired) => tryGraph(graph, fired)),
          Effect.provideService(WorkflowForge, forge),
        );
        assert.deepStrictEqual(wrote, []);
        const shown = tried.steps.find((each) => each.step === "s");
        assert.notStrictEqual(shown?.outcome, "failed", shown?.text);
        const action = step.type === "issue" || step.type === "pullRequest" ? step.action : "";
        const writes =
          (step.type === "issue" &&
            Object.entries(ISSUE_ACTIONS).some(
              ([name, does]) => name === action && does === "writes",
            )) ||
          (step.type === "pullRequest" &&
            Object.entries(PULL_REQUEST_ACTIONS).some(
              ([name, does]) => name === action && does === "writes",
            ));
        if (writes) assert.strictEqual(shown?.outcome, "held");
        // A bot is never launched by a try.
        if (step.type === "bot") {
          assert.deepStrictEqual([shown?.outcome, shown?.text], ["skipped", "Study it"]);
        }
      }
    }),
  );

  it.effect("is tried on the newest issue it would start on, and fills in what it reads", () =>
    Effect.gen(function* () {
      const { forge } = setUp();
      const graph: AutomationGraph = {
        trigger: { type: "issueOpened", project: "project-1", labels: ["bug"] },
        steps: [
          {
            id: "ask",
            title: "",
            type: "issue",
            action: "comment",
            project: "project-1",
            issue: FROM_TRIGGER,
            body: [
              { text: "About " },
              { ref: { step: "trigger", path: ["title"] } },
              { text: ": " },
              { ref: { step: "trigger", path: ["labels", "name"] } },
            ],
          },
        ],
        links: [{ from: "trigger", to: "ask" }],
      };
      const tried = yield* triedOn(graph.trigger, null).pipe(
        Effect.flatMap((fired) => tryGraph(graph, fired)),
        Effect.provideService(WorkflowForge, forge),
      );
      assert.deepStrictEqual(tried.steps.length, 2);
      assert.strictEqual(tried.on, "VEL-52");
      assert.deepStrictEqual(tried.steps, [
        { step: "trigger", outcome: "read", text: "Paid twice" },
        {
          step: "ask",
          outcome: "held",
          text: "About Paid twice: bug, payment",
          on: { name: "VEL-52", title: "Paid twice", url: tried.url ?? "none" },
        },
      ]);
    }),
  );

  it("tells what the automation reads of an item from what it does not", () => {
    const issue = {
      host: "linear.app",
      scope: "VEL",
      key: "VEL-52",
      url: "https://linear.app/t/issue/VEL-52/before",
      title: "Before",
      commentCount: 0,
      labels: [{ name: "bug" }],
    };
    const says = (body: AutomationValue): AutomationGraph =>
      graphOf({
        id: "say",
        title: "",
        type: "issue",
        action: "comment",
        project: "project-1",
        issue: FROM_TRIGGER,
        body,
      });
    const renamed = { ...issue, url: "https://linear.app/t/issue/VEL-52/after", title: "After" };
    const same = (graph: AutomationGraph, other: typeof issue) =>
      readOf(graph, issue) === readOf(graph, other);
    // It writes on the issue and reads nothing of it: under a new title, it is still that one.
    assert.isTrue(same(says(text("Hi")), renamed));
    assert.isTrue(same(says(text("Hi")), { ...issue, commentCount: 4 }));
    assert.isFalse(same(says(text("Hi")), { ...issue, key: "VEL-60" }));
    const reads = (path: string) => says([{ ref: { step: "trigger", path: path.split(".") } }]);
    assert.isFalse(same(reads("title"), renamed));
    assert.isFalse(same(reads("url"), renamed));
    assert.isTrue(same(reads("labels.name"), renamed));
    assert.isFalse(same(reads("labels.name"), { ...issue, labels: [{ name: "urgent" }] }));
    // A tracker gives the labels in no set order.
    const labeled = { ...issue, labels: [{ name: "bug" }, { name: "urgent" }] };
    assert.strictEqual(
      readOf(reads("labels.name"), labeled),
      readOf(reads("labels.name"), { ...labeled, labels: labeled.labels.toReversed() }),
    );
    assert.strictEqual(thingOf(issue), thingOf(renamed));
  });

  it.effect("walks what each approval leads to refused, once for each thing it says", () =>
    Effect.gen(function* () {
      const { fake, forge, wrote } = setUp();
      fake.pullRequests.push(pullRequestOf({ number: 7, createdAt: "2026-12-01T09:00:00.000Z" }));
      const ask = (id: string) =>
        ({ id, title: "", type: "approval", question: text("Go?") }) as const;
      const say = (id: string, body: AutomationValue) =>
        ({
          id,
          title: "",
          type: "pullRequest",
          action: "comment",
          project: "project-1",
          pullRequest: text(PULL_REQUEST),
          body,
        }) as const;
      const graph: AutomationGraph = {
        trigger: { type: "manual" },
        steps: [
          ask("first"),
          ask("second"),
          say("yes", text("Yes")),
          say("no", [{ text: "No, " }, { ref: { step: "second", path: ["approved"] } }]),
        ],
        links: [
          { from: "trigger", to: "first" },
          { from: "first", to: "second", branch: "yes" },
          { from: "first", to: "second", branch: "no" },
          { from: "second", to: "yes", branch: "yes" },
          { from: "second", to: "no", branch: "no" },
        ],
      };
      const tried = yield* tryGraph(graph, null).pipe(Effect.provideService(WorkflowForge, forge));
      const path = (steps: ReadonlyArray<AutomationTryStep>) =>
        steps.map(({ step, text: written }) => [step, written]);
      assert.deepStrictEqual(path(tried.steps).slice(1), [
        ["first", "Go?"],
        ["second", "Go?"],
        ["yes", "Yes"],
      ]);
      assert.deepStrictEqual(
        tried.refusals?.map(({ step, after, steps }) => [step, after, path(steps)]),
        [
          [
            "first",
            [],
            [
              ["second", "Go?"],
              ["yes", "Yes"],
            ],
          ],
          ["second", ["first"], [["no", "No, false"]]],
        ],
      );
      assert.deepStrictEqual(wrote, []);
    }),
  );

  it.effect("says what is not known in advance as such, and a read that fails as failed", () =>
    Effect.gen(function* () {
      const { fake, forge } = setUp();
      const known = issueOf({ key: "98", createdAt: "2026-12-20T09:00:00Z", title: "Known" });
      fake.issues.push(known);
      const from = (step: string, ...path: Array<string>) => [{ ref: { step, path } }];
      const readAt = (issue: AutomationValue) =>
        ({
          id: "look",
          title: "",
          type: "issue",
          action: "read",
          project: "project-1",
          issue,
        }) as const;
      const flow = { id: "flow", title: "", type: "workflow", workflow: "w" } as const;
      const ask = { id: "ask", title: "", type: "approval", question: text("Go?") } as const;
      const rule = (left: AutomationValue) =>
        ({
          id: "rule",
          title: "",
          type: "condition",
          rules: [{ left, operator: "equals", right: text("x") }],
        }) as const;
      const tried = (...steps: ReadonlyArray<AutomationStep>) =>
        tryGraph(
          {
            trigger: { type: "manual" },
            steps,
            links: steps.map((step, at) => {
              const before = steps[at - 1];
              return before === undefined
                ? { from: "trigger", to: step.id }
                : {
                    from: before.id,
                    to: step.id,
                    ...(before.type === "approval" ? { branch: "yes" } : {}),
                  };
            }),
          },
          null,
        ).pipe(
          Effect.provideService(WorkflowForge, forge),
          Effect.map((result) => result.steps.slice(1).map((each) => [each.outcome, each.needs])),
        );
      const skipped = ["skipped", undefined];
      assert.deepStrictEqual(yield* tried(flow, readAt(from("flow", "value"))), [
        skipped,
        ["skipped", "flow"],
      ]);
      assert.deepStrictEqual(yield* tried(ask, rule(from("ask", "answered"))), [
        ["held", undefined],
        ["skipped", "ask"],
      ]);
      assert.deepStrictEqual(yield* tried(ask, rule(from("ask", "approved"))), [
        ["held", undefined],
        ["decided", undefined],
      ]);
      // Started by nobody yet, who does it is known on that run only.
      assert.deepStrictEqual(yield* tried(rule(from("trigger", "startedBy"))), [
        ["skipped", "trigger"],
      ]);
      // The app was asked, and did not give it: that is a failure, whatever came before.
      assert.deepStrictEqual(yield* tried(flow, readAt(text("https://linear.app/t/issue/NO-1"))), [
        skipped,
        ["failed", undefined],
      ]);
    }),
  );

  it.effect("asks no service for an issue or a pull request without its address", () =>
    Effect.gen(function* () {
      const { forge } = setUp();
      const asked: Array<string> = [];
      const never = (name: string) => () =>
        Effect.suspend(() => {
          asked.push(name);
          return Effect.die(new Error(`A try read ${name}.`));
        });
      const service = {
        ...forge,
        issues: { ...forge.issues, read: never("issue") },
        pullRequests: { ...forge.pullRequests, read: never("pullRequest") },
      };
      const read = { id: "s", title: "", action: "read", project: "project-1" } as const;
      const lastOf = (step: AutomationStep) =>
        tryGraph({ ...graphOf(step), trigger: null }, null).pipe(
          Effect.provideService(WorkflowForge, service),
          Effect.map(({ steps }) => [steps.at(-1)?.outcome, steps.at(-1)?.needs]),
        );
      const started = [{ ref: { step: "trigger", path: ["url"] } }];
      const unknown = ["skipped", "trigger"];
      assert.deepStrictEqual(yield* lastOf({ ...read, type: "issue", issue: started }), unknown);
      assert.deepStrictEqual(
        yield* lastOf({ ...read, type: "pullRequest", pullRequest: started }),
        unknown,
      );
      assert.deepStrictEqual(yield* lastOf({ ...read, type: "issue", issue: [] }), [
        "failed",
        undefined,
      ]);
      assert.deepStrictEqual(asked, []);
    }),
  );

  it.effect("says why a step failed for the app to say it, not in the server's words alone", () =>
    Effect.gen(function* () {
      const { forge } = setUp();
      const failureOf = (step: AutomationStep, service = forge) =>
        tryGraph(graphOf(step), { title: "Paid twice" }).pipe(
          Effect.provideService(WorkflowForge, service),
          Effect.map((result) => result.steps.at(-1)?.failure),
        );
      const compared: AutomationStep = {
        id: "s",
        title: "",
        type: "condition",
        rules: [
          {
            left: [{ ref: { step: "trigger", path: ["title"] } }],
            operator: "greaterThan",
            right: text("3"),
          },
        ],
      };
      assert.deepStrictEqual(yield* failureOf(compared), {
        code: "notANumber",
        name: "Paid twice",
      });
      const isBusy = new WorkflowForgeError({
        reason: "Too many requests.",
        trouble: "waiting",
        service: "linear",
      });
      const busy = {
        ...forge,
        issues: { ...forge.issues, read: () => Effect.fail(isBusy) },
      };
      const read: AutomationStep = {
        id: "s",
        title: "",
        type: "issue",
        action: "read",
        project: "project-1",
        issue: text("https://linear.app/atelier/issue/VEL-52"),
      };
      assert.deepStrictEqual(yield* failureOf(read, busy), { code: "waiting", service: "linear" });
    }),
  );

  it.effect("reads the description only when a step uses it", () =>
    Effect.gen(function* () {
      const { fake, forge } = setUp();
      const issue = issueOf({ key: "98", createdAt: "2026-12-20T09:00:00Z" });
      fake.issues.push(issue);
      fake.bodies.set(issue.url, "It charged me twice.");
      const trigger = { type: "issueOpened", project: "project-1" } as const;
      const { plain, whole } = yield* Effect.all({
        plain: itemAt(trigger, issue.url),
        whole: itemAt(trigger, issue.url, { body: true }),
      }).pipe(Effect.provideService(WorkflowForge, forge));
      assert.isFalse("body" in (plain ?? {}));
      assert.strictEqual(whole?.["body"], "It charged me twice.");
    }),
  );

  it.effect("says which step has too many ways to it, instead of failing", () =>
    Effect.gen(function* () {
      const { forge } = setUp();
      // Each approval says how the ones before it went: no two ways to it read the same.
      const asks = Array.from({ length: 12 }, (_, at) => ({
        id: `ask${at}`,
        title: "",
        type: "approval" as const,
        question: Array.from({ length: at }, (_each, before) => ({
          ref: { step: `ask${before}`, path: ["approved"] },
        })),
      }));
      const tried = yield* tryGraph(
        {
          trigger: { type: "manual" },
          steps: asks,
          links: asks.flatMap((ask, at) => {
            const before = asks[at - 1];
            return before === undefined
              ? [{ from: "trigger", to: ask.id }]
              : (["yes", "no"] as const).map((branch) => ({ from: before.id, to: ask.id, branch }));
          }),
        },
        null,
      ).pipe(Effect.provideService(WorkflowForge, forge));
      const all = [tried, ...(tried.refusals ?? [])].flatMap((path) => path.steps);
      assert.isFalse(all.some((each) => each.outcome === "failed"));
      assert.isTrue(all.some((each) => each.needs === each.step));
    }),
  );

  it.effect("fails no automation the editor lets out, for what is only known on a run", () =>
    Effect.gen(function* () {
      const { fake, forge } = setUp();
      fake.issues.push(...ISSUES);
      let tried = 0;
      for (let seed = 1; seed <= 1_500; seed++) {
        const { graph, answered } = randomAutomation(seed);
        if (automationProblems(graph, { publishing: true }).length > 0) continue;
        tried += 1;
        const [issue] = fake.issues;
        const fired =
          graph.trigger?.type === "manual"
            ? seed % 2 === 0
              ? null
              : { startedBy: "Ana", startedAt: "2026-12-20T09:00:00Z" }
            : yield* itemAt(graph.trigger, issue?.url ?? "").pipe(
                Effect.provideService(WorkflowForge, forge),
              );
        const result = yield* tryGraph(graph, fired, [], answered).pipe(
          Effect.provideService(WorkflowForge, forge),
        );
        const failed = [result, ...(result.refusals ?? [])]
          .flatMap((path) => path.steps)
          .filter((each) => each.outcome === "failed");
        assert.deepStrictEqual(failed, [], `seed ${seed}`);
      }
      assert.isAbove(tried, 500);
    }),
  );

  it.effect("tries an issue change only on an issue that already carries what it waits for", () =>
    Effect.gen(function* () {
      const { fake, forge } = setUp();
      fake.issues.push(
        issueOf({ key: "60", createdAt: "2026-12-02T09:00:00.000Z", title: "A real one" }),
        issueOf({
          key: "40",
          createdAt: "2026-11-01T09:00:00.000Z",
          title: "The test one",
          labels: ["essai-automatisation"],
        }),
      );
      const trigger = {
        type: "issueChanged",
        project: "project-1",
        change: "label",
        to: "essai-automatisation",
      } as const;
      const fired = yield* triedOn(trigger, null).pipe(Effect.provideService(WorkflowForge, forge));
      assert.strictEqual(fired?.["title"], "The test one");
      const none = yield* triedOn({ ...trigger, to: "nobody-has-it" }, null).pipe(
        Effect.provideService(WorkflowForge, forge),
      );
      assert.strictEqual(none, null);
    }),
  );

  it.effect("compares whole items of a list, and the item of a list of one", () =>
    Effect.gen(function* () {
      const { forge } = setUp();
      const ruled = (operator: "contains" | "equals", right: string): AutomationGraph => ({
        trigger: { type: "issueOpened", project: "project-1" },
        steps: [
          {
            id: "check",
            title: "",
            type: "condition",
            rules: [
              {
                left: [{ ref: { step: "trigger", path: ["labels", "name"] } }],
                operator,
                right: text(right),
              },
            ],
          },
        ],
        links: [{ from: "trigger", to: "check" }],
      });
      const branchOf = (graph: AutomationGraph, labels: ReadonlyArray<string>) =>
        tryGraph(graph, { title: "T", labels: labels.map((name) => ({ name })) }).pipe(
          Effect.map((tried) => tried.steps.find((each) => each.step === "check")?.branch),
          Effect.provideService(WorkflowForge, forge),
        );
      assert.strictEqual(yield* branchOf(ruled("contains", "pay"), ["bug", "payment"]), "no");
      assert.strictEqual(yield* branchOf(ruled("contains", "Payment"), ["bug", "payment"]), "yes");
      assert.strictEqual(yield* branchOf(ruled("equals", "bug"), ["bug"]), "yes");
    }),
  );

  it.effect("says the infos that are empty on the item it is tried on", () =>
    Effect.gen(function* () {
      const { forge } = setUp();
      const graph: AutomationGraph = {
        trigger: { type: "issueOpened", project: "project-1" },
        steps: [
          {
            id: "tell",
            title: "",
            type: "notify",
            message: [
              { ref: { step: "trigger", path: ["title"] } },
              { ref: { step: "trigger", path: ["author", "login"] } },
            ],
          },
        ],
        links: [{ from: "trigger", to: "tell" }],
      };
      const tried = yield* tryGraph(graph, { title: "T" }).pipe(
        Effect.provideService(WorkflowForge, forge),
      );
      assert.deepStrictEqual(tried.steps.find((each) => each.step === "tell")?.empty, [
        "trigger:author.login",
      ]);
    }),
  );

  it.effect("reads a pull request by its address as the listing gives it", () =>
    Effect.gen(function* () {
      const { forge } = setUp();
      const trigger = { type: "pullRequestOpened", project: "project-1" } as const;
      const { listed, read } = yield* Effect.all({
        listed: triedOn(trigger, null),
        read: itemAt(trigger, ` ${PULL_REQUEST} `),
      }).pipe(Effect.provideService(WorkflowForge, forge));
      const { viewerReviewRequested, ...known } = listed ?? {};
      assert.strictEqual(viewerReviewRequested, false);
      assert.strictEqual(known["host"], "github.com");
      assert.deepStrictEqual(read, known);
    }),
  );

  it.effect("offers the last run's item first, as it is now, and not once it no longer suits", () =>
    Effect.gen(function* () {
      const { fake, forge } = setUp();
      const older = pullRequestOf({ number: 3, createdAt: "2026-11-01T09:00:00.000Z" });
      fake.pullRequests.push(older);
      const trigger = { type: "pullRequestOpened", project: "project-1" } as const;
      const offered = (last: Parameters<typeof tryItems>[1]) =>
        Effect.map(tryItems(trigger, last), ({ items }) =>
          items.map((each) => each["number"]),
        ).pipe(Effect.provideService(WorkflowForge, forge));
      const last = yield* itemAt(trigger, older.url).pipe(
        Effect.provideService(WorkflowForge, forge),
      );
      assert.deepStrictEqual(yield* offered(last), [3, 7]);
      fake.pullRequests[1] = { ...older, state: "merged" };
      assert.deepStrictEqual(yield* offered(last), [7]);
    }),
  );

  it.effect("refuses a pull request by its address when it does not suit", () =>
    Effect.gen(function* () {
      const { fake, forge } = setUp();
      const createdAt = "2026-12-02T09:00:00.000Z";
      const closed = pullRequestOf({ number: 8, createdAt, state: "closed", labels: ["bug"] });
      const merged = pullRequestOf({ number: 9, createdAt, state: "merged", labels: ["bug"] });
      const labelled = pullRequestOf({ number: 10, createdAt, labels: ["bug"] });
      const elsewhere = pullRequestOf({
        number: 11,
        createdAt,
        project: "project-2",
        repository: "acme/other",
        labels: ["bug"],
      });
      fake.pullRequests.push(closed, merged, labelled, elsewhere);
      const read = (url: string) =>
        itemAt({ type: "pullRequestOpened", project: "project-1", labels: ["bug"] }, url).pipe(
          Effect.provideService(WorkflowForge, forge),
        );
      assert.strictEqual((yield* read(labelled.url))?.["number"], 10);
      assert.strictEqual(yield* read(PULL_REQUEST), null);
      assert.strictEqual(yield* read(closed.url), null);
      assert.strictEqual(yield* read(merged.url), null);
      const refused = yield* Effect.flip(read(elsewhere.url));
      assert.include(refused.reason, "is not in a repository of the project");
    }),
  );

  it.effect.each(["linear", "github", "jira"])(
    "reads a %s issue by its address as the listing gives it",
    (tracker) =>
      Effect.gen(function* () {
        const { fake, forge } = setUp();
        const createdAt = "2026-12-02T09:00:00.000Z";
        const issue = issueOf({ key: "60", createdAt, tracker, labels: ["bug"], author: "ann" });
        fake.issues.push(issue);
        const trigger = { type: "issueOpened", project: "project-1" } as const;
        const { listed, read } = yield* Effect.all({
          listed: triedOn(trigger, null),
          read: itemAt(trigger, issue.url),
        }).pipe(Effect.provideService(WorkflowForge, forge));
        assert.strictEqual(read?.["displayKey"], "VEL-60");
        assert.deepStrictEqual(read, listed);
      }),
  );
});
