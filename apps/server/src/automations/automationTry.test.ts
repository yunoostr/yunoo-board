// A try writes nothing in an app: every step type and every action is tried on a tracker whose
// writes fail the test, and every method of the tracker is known as a read or a write.
import { assert, describe, it } from "@effect/vitest";
import {
  AUTOMATION_ISSUE_ACTIONS,
  AUTOMATION_PULL_REQUEST_ACTIONS,
  AUTOMATION_STEP_TYPES,
  type AutomationGraph,
  type AutomationStep,
  type AutomationStepType,
  type AutomationTryStep,
  type AutomationValue,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { WorkflowForge } from "../workflows/WorkflowForge.ts";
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
    "listPage",
    "listsByCreation",
    "stateNames",
    "labelNames",
    "servicesOf",
    "allServices",
    "read",
    "owns",
  ],
  pullRequests: ["list", "listPage", "notListingByCreation", "read", "comments"],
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
        tried.refusals?.map(({ step, steps }) => [step, path(steps)]),
        [
          [
            "first",
            [
              ["second", "Go?"],
              ["yes", "Yes"],
            ],
          ],
          ["second", [["no", "No, false"]]],
        ],
      );
      assert.deepStrictEqual(wrote, []);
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
