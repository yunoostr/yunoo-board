import {
  type Automation,
  type AutomationGraph,
  AutomationId,
  type AutomationStep,
  type Bot,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  graphChanges as changesBetween,
  reviewedChange,
  textChange,
  type ToldChain,
  unseenSettings as unseenIn,
  wholeAutomation,
} from "./automationReview.logic";

const notify = (id: string, words = "Hello"): AutomationStep => ({
  id,
  title: "",
  type: "notify",
  message: [{ text: words }],
});
const approval = (id: string): Extract<AutomationStep, { readonly type: "approval" }> => ({
  id,
  title: "",
  type: "approval",
  question: [{ text: "Go?" }],
});
const chain = (...steps: ReadonlyArray<AutomationStep>): AutomationGraph => ({
  trigger: { type: "manual" },
  steps,
  links: steps.map((step, index) => ({ from: steps[index - 1]?.id ?? "trigger", to: step.id })),
});
const noBots = () => undefined;
const graphChanges = (before: AutomationGraph, after: AutomationGraph) =>
  changesBetween(before, after, noBots);
const unseenSettings = (graph: AutomationGraph) => unseenIn(graph, noBots);
const kinds = (before: AutomationGraph, after: AutomationGraph) =>
  graphChanges(before, after).map((change) => change.kind);

describe("graphChanges", () => {
  it("says nothing of the same graph, whatever the order of its fields", () => {
    const step = notify("a");
    const turned = Object.fromEntries(Object.entries(step).toReversed()) as AutomationStep;
    expect(graphChanges(chain(step), chain(turned))).toEqual([]);
  });

  it("tells a step put between two others once, not the path it is put on", () => {
    expect(
      kinds(chain(notify("a"), notify("b")), chain(notify("a"), notify("c"), notify("b"))),
    ).toEqual(["added"]);
  });

  it("tells a step taken out", () => {
    expect(kinds(chain(notify("a"), notify("b")), chain(notify("b")))).toEqual(["removed"]);
  });

  it("tells two steps that changed places, which no setting shows", () => {
    expect(
      new Set(kinds(chain(notify("a"), notify("b")), chain(notify("b"), notify("a")))),
    ).toEqual(new Set(["path"]));
  });

  it("tells a step moved to the other path of a question", () => {
    const on = (branch: "yes" | "no"): AutomationGraph => ({
      trigger: { type: "manual" },
      steps: [approval("ask"), notify("a")],
      links: [
        { from: "trigger", to: "ask" },
        { from: "ask", to: "a", branch },
      ],
    });
    const changes = graphChanges(on("yes"), on("no"));
    expect(changes).toMatchObject([
      { kind: "path", place: { from: "ask", branch: "yes" }, to: [] },
      { kind: "path", place: { from: "ask", branch: "no" }, to: [{ id: "a" }] },
    ]);
  });

  it("tells a step of another type under the same id as another step", () => {
    expect(kinds(chain(notify("a")), chain(approval("a"))).toSorted()).toEqual([
      "added",
      "removed",
    ]);
  });

  it("gives what each setting was and is, one taken away included", () => {
    const before: AutomationStep = { ...approval("ask"), timeout: { amount: 1, unit: "days" } };
    expect(graphChanges(chain(before), chain(approval("ask")))).toEqual([
      {
        kind: "changed",
        step: approval("ask"),
        settings: [{ name: "timeout", before: { amount: 1, unit: "days" }, after: null }],
      },
    ]);
  });

  it("tells a start of another kind, and a setting of the whole", () => {
    const before = chain(notify("a"));
    const after: AutomationGraph = {
      ...before,
      trigger: { type: "interval", everyMinutes: 5 },
      whileRunning: "parallel",
    };
    expect(graphChanges(before, after)).toMatchObject([
      { kind: "start", isOther: true },
      { kind: "whole", setting: { name: "whileRunning", before: null, after: "parallel" } },
    ]);
  });

  it("says what an added step's panel does not show: an approval that passes by itself", () => {
    const passes: AutomationStep = {
      ...approval("ask"),
      timeout: { amount: 1, unit: "minutes" },
      onTimeout: "approve",
    };
    expect(graphChanges(chain(), chain(passes))).toMatchObject([
      { kind: "added", unseen: [{ name: "timeout" }, { name: "onTimeout", after: "approve" }] },
    ]);
    expect(unseenSettings(chain(passes, notify("a")))).toMatchObject([
      { kind: "added", step: { id: "ask" } },
    ]);
  });
});

it("says of a new automation called by a service whether its calls are checked", () => {
  const graph: AutomationGraph = {
    ...chain(notify("a")),
    trigger: {
      type: "webhook",
      verifySignature: false,
      signature: { header: "x-signed", encoding: "hex" },
      ignoreDuplicates: false,
    },
  };
  expect(unseenSettings(graph)).toMatchObject([
    {
      kind: "start",
      settings: [
        { name: "verifySignature", after: false },
        { name: "signature", after: { header: "x-signed" } },
        { name: "ignoreDuplicates", after: false },
      ],
    },
  ]);
  expect(unseenSettings(chain(notify("a")))).toEqual([]);
});

describe("what a step's bot may do", () => {
  type Mode = Bot["permissions"];
  const study = (runtimeMode?: Mode): AutomationStep => ({
    id: "study",
    title: "",
    type: "bot",
    bot: "hugo",
    ...(runtimeMode === undefined ? {} : { runtimeMode }),
  });
  const byIssue = (step: AutomationStep): AutomationGraph => ({
    ...chain(step),
    trigger: { type: "issueOpened", project: "p" },
  });
  const rights = (before: AutomationGraph, after: AutomationGraph, own?: Mode) =>
    changesBetween(before, after, () => own).flatMap((change) =>
      change.kind === "changed" ? change.settings : [],
    );

  it.each<{
    when: string;
    from: AutomationGraph;
    to: AutomationGraph;
    own?: Mode;
    is: Array<string>;
  }>([
    {
      when: "its start is no longer a stranger's",
      from: byIssue(study()),
      to: chain(study()),
      own: "full-access",
      is: ["approval-required", "full-access"],
    },
    {
      when: "a stranger may start it now",
      from: chain(study()),
      to: byIssue(study()),
      own: "auto",
      is: ["auto", "approval-required"],
    },
    {
      when: "its machine alone knows its bot",
      from: byIssue(study()),
      to: chain(study()),
      is: ["approval-required", "own"],
    },
    {
      when: "it is given more than its bot has",
      from: byIssue(study()),
      to: byIssue(study("full-access")),
      own: "auto",
      is: ["approval-required", "auto"],
    },
    {
      when: "its own setting comes to the same",
      from: byIssue(study()),
      to: byIssue(study("approval-required")),
      own: "auto",
      is: ["approval-required", "approval-required"],
    },
  ])("is told when $when", ({ from, to, own, is: [before, after] }) => {
    expect(rights(from, to, own)).toEqual([{ name: "runtimeMode", before, after }]);
  });

  it("is not told again when another start leaves it as it was", () => {
    expect(rights(byIssue(study()), chain(study()), "approval-required")).toEqual([]);
    expect(rights(byIssue(study("auto")), chain(study("auto")), "full-access")).toEqual([]);
  });
});

describe("reviewedChange", () => {
  const automation = (published: AutomationGraph | null, draft: AutomationGraph): Automation => ({
    id: AutomationId.make("a1"),
    name: "Tri",
    enabled: true,
    publishedVersion: published === null ? null : 1,
    createdAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
    draft: { graph: draft, revision: 1, updatedAt: "2026-12-20T09:00:00.000Z", problems: [] },
    published,
  });

  it("tells the owner's own waiting changes apart from the bot's", () => {
    const published = chain(notify("a"));
    const draft = chain(notify("a", "Mine"));
    const graph = chain(notify("a", "Mine"), notify("b"));
    const { byBot, byOwner, marks } = reviewedChange(
      {
        automation: automation(published, draft),
        graph,
      },
      noBots,
    );
    expect(byBot).toMatchObject([{ kind: "added", step: { id: "b" } }]);
    expect(byOwner).toMatchObject([{ kind: "changed", step: { id: "a" } }]);
    expect([...marks]).toEqual([
      ["a", { kind: "changed", by: "owner" }],
      ["b", { kind: "added", by: "bot" }],
    ]);
  });

  it("holds nothing against the owner in a draft that never ran", () => {
    const { byOwner } = reviewedChange(
      {
        automation: automation(null, chain(notify("a"))),
        graph: chain(notify("a")),
      },
      noBots,
    );
    expect(byOwner).toEqual([]);
  });
});

describe("textChange", () => {
  it.each([
    ["Read it.", "Read it. Say if it is a double.", "", "Say if it is a double."],
    ["Read it. Be kind.", "Read it.", "Be kind.", ""],
    ["Wait 3 days", "Wait 5 days", "3", "5"],
    ["", "All new", "", "All new"],
    ["a a", "a", "a", ""],
  ])("from “%s” to “%s”", (before, after, removed, added) => {
    expect(textChange(before, after)).toEqual({ removed, added });
  });
});

describe("wholeAutomation", () => {
  const link = (from: string, to: string, branch?: "yes" | "no") => ({
    from,
    to,
    ...(branch === undefined ? {} : { branch }),
  });
  /** What is told, in short: a list for what runs in a row, an object for the answers. */
  type Said = ReadonlyArray<string | { readonly [answer: string]: Said }>;
  const said = (chain: ToldChain): Said => [
    ...chain.rows.map((row) =>
      row.kind === "added"
        ? [
            row.step.id,
            ...(row.alsoAfter ?? []).map(({ branch, from }) => `also ${from} ${branch ?? ""}`),
          ].join(", ")
        : row.kind,
    ),
    ...chain.next.map((path) => {
      const then =
        path.kind === "chain"
          ? said(path.chain)
          : [path.kind === "joins" ? `goes on with ${path.step.id}` : "stops"];
      return path.place.branch === undefined ? (then[0] ?? "") : { [path.place.branch]: then };
    }),
  ];
  const whole = (steps: ReadonlyArray<AutomationStep>, links: AutomationGraph["links"]) =>
    wholeAutomation({ trigger: { type: "manual" }, steps, links }, noBots);

  it("follows the links, not the order the steps were added in", () => {
    const { chain } = whole(
      [notify("last"), approval("ask"), notify("first")],
      [link("ask", "last", "yes"), link("first", "ask"), link("trigger", "first")],
    );
    expect(said(chain)).toEqual([
      "start",
      "first",
      "ask",
      { yes: ["last", "stops"] },
      { no: ["stops"] },
    ]);
  });

  it("tells what is done after a no under that no", () => {
    const { chain } = whole(
      [approval("ask"), notify("written")],
      [link("trigger", "ask"), link("ask", "written", "no")],
    );
    expect(said(chain)).toEqual(["start", "ask", { yes: ["stops"] }, { no: ["written", "stops"] }]);
  });

  it("says of a step both answers lead to that it runs after either", () => {
    const { chain } = whole(
      [approval("ask"), notify("a"), notify("both")],
      [
        link("trigger", "ask"),
        link("ask", "a", "yes"),
        link("a", "both"),
        link("ask", "both", "no"),
      ],
    );
    expect(said(chain)).toEqual([
      "start",
      "ask",
      { yes: ["a", "both, also ask no", "stops"] },
      { no: ["goes on with both"] },
    ]);
  });

  it("tells apart the steps nothing starts", () => {
    const { chain, loose } = whole(
      [notify("second"), notify("a"), notify("first")],
      [link("trigger", "a"), link("first", "second")],
    );
    expect(said(chain)).toEqual(["start", "a", "stops"]);
    expect(loose.map(said)).toEqual([["first", "second", "stops"]]);
  });

  it("tells what each step is set to, but not the name its bot gave it", () => {
    const ask = {
      ...approval("ask"),
      title: "Harmless",
      timeout: { amount: 1, unit: "days" },
    } as const;
    const { chain } = whole([ask], [link("trigger", "ask")]);
    const names = chain.rows.flatMap((row) =>
      row.kind === "added" ? row.unseen.map(({ name }) => name) : [],
    );
    expect(names).toEqual(expect.arrayContaining(["question", "timeout"]));
    expect(names).not.toContain("title");
  });
});
