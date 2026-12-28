import {
  applyWorkflowRunsUpdate,
  AutomationRunError,
  WORKFLOW_RUN_CUT_OFF,
  WorkflowDoubtError,
  WorkflowMovedOnError,
  WorkflowRequestError,
  WorkflowStepStartingError,
  type WorkflowQuestion,
  type WorkflowRun,
  type WorkflowStep,
} from "@yunoo/contracts";
import type { M } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  type WorkflowBeat,
  workflowBeatProblem,
  allWorkflowRunNodes,
  buildWorkflowFeed,
  buildWorkflowTimeline,
  codeWorkflowQuestions,
  codeWorkflows,
  defaultWorkflowListTab,
  defaultWorkflowRunId,
  groupWorkflowRuns,
  readWorkflowQuestion,
  workflowAgentSummary,
  workflowChip,
  workflowFlowFocus,
  stepAsksLines,
  stepPausedText,
  withAsksBelow,
  workflowMisfitText,
  workflowPausedBeat,
  workflowPauseNote,
  workflowRunAbout,
  workflowRunAsking,
  workflowRunInvolves,
  workflowRunLists,
  workflowRunNow,
  workflowNotDoneText,
  workflowResumeInput,
  stuckRunsText,
  workflowRunShown,
  workflowRunToAct,
  isWorkflowAtWork,
  isWorkflowRefusal,
  isWorkflowRunCutOff,
  isWorkflowRunFinal,
  workflowAnswerHeldText,
  workflowPausedDetail,
  workflowStepCutText,
  workflowRunRefreshKey,
  workflowRunChildren,
  workflowRunState,
  workflowOneLine,
  workflowSaidStart,
  workflowTriggerLine,
} from "./workflows.ts";

const two = (value: number) => String(value).padStart(2, "0");
const at = (minute: number, second = 0) => `2026-11-01T00:${two(minute)}:${two(second)}.000Z`;

const run = (runId: string, fields: Partial<WorkflowRun> = {}): WorkflowRun => ({
  runId,
  workflow: "release",
  version: 1,
  title: runId,
  status: "running",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: at(0),
  updatedAt: at(0),
  endedAt: null,
  ...fields,
});
const step = (
  name: string,
  kind: WorkflowStep["kind"],
  from: string,
  to: string | null,
  fields: Partial<WorkflowStep> = {},
): WorkflowStep => ({
  name,
  kind,
  status: to === null ? "running" : "completed",
  attempts: 1,
  detail: null,
  threadId: null,
  environmentId: null,
  result: null,
  said: null,
  startedAt: from,
  endedAt: to,
  ...fields,
});
const question = (runId: string, request: unknown = { title: "Ship?" }): WorkflowQuestion => ({
  runId,
  name: "approve",
  request: request as never,
  askedAt: at(1),
  thread: null,
});

describe("groupWorkflowRuns", () => {
  const registered = [
    { name: "release", version: 1, triggers: ["webhook tags"] },
    { name: "check", version: 1, triggers: [] },
    { name: "report", version: 2, triggers: ["daily at 09:00"] },
  ];

  it("puts what waits on a person first, then each workflow with its own runs", () => {
    const groups = groupWorkflowRuns(
      registered,
      [
        run("done", { status: "completed", endedAt: at(9) }),
        run("busy"),
        run("parent", { status: "waiting", detail: "check" }),
        // The child is what is paused, so its parent is the entry that needs someone.
        run("child", {
          workflow: "check",
          status: "paused",
          parentRunId: "parent",
          parentStep: "check",
        }),
        run("asks", { workflow: "old", status: "waiting", detail: "approve" }),
        run("orphan", { workflow: "old", status: "completed", endedAt: at(8), parentRunId: "x" }),
      ],
      [question("asks")],
    );
    expect(groups.needsYou.map((node) => node.run.runId)).toEqual(["parent", "asks"]);
    expect(groups.needsYou[0]?.children.map((node) => node.run.runId)).toEqual(["child"]);
    expect(
      groups.workflows.map((section) => [
        section.name,
        workflowTriggerLine(section),
        [...section.active, ...section.finished].map((node) => node.run.runId),
      ]),
    ).toEqual([
      // What is under way comes first, then what has run, then what only exists.
      ["release", "Starts on webhook tags", ["busy", "done"]],
      ["old", "No longer registered on this server", ["orphan"]],
      ["check", "Runs as part of other workflows", []],
      ["report", "Starts on daily at 09:00", []],
    ]);
    expect(allWorkflowRunNodes(groups).map((node) => node.run.runId)).toEqual([
      "parent",
      "child",
      "asks",
      "busy",
      "done",
      "orphan",
    ]);
    // Opening the page lands on the first thing to act on, not on its untroubled parent.
    expect(defaultWorkflowRunId(groups)).toBe("child");
  });
});

describe("the list of runs", () => {
  const only = (fields: Partial<WorkflowRun>, questions: ReadonlyArray<WorkflowQuestion> = []) =>
    allWorkflowRunNodes(groupWorkflowRuns([], [run("a", fields)], questions))[0]!;

  it("gives a run the word the thread list would, and says what it is at", () => {
    const told = (fields: Partial<WorkflowRun>, questions?: ReadonlyArray<WorkflowQuestion>) => {
      const node = only(fields, questions);
      return `${workflowRunState(node).word}: ${workflowRunNow(node)}`;
    };
    expect(told({ status: "waiting", detail: "agent review" })).toBe("Working: review is working");
    expect(told({ status: "waiting", detail: "asks review" })).toBe(
      "Needs you: review waits for your answer",
    );
    expect(told({ status: "waiting", detail: "away review\nStudio Mac" })).toBe(
      "Waiting: review waits for Studio Mac to be back online",
    );
    expect(told({ status: "waiting", detail: "sleep night" })).toBe("Sleeping: Sleeping at night");
    expect(told({ status: "waiting", detail: "ci" })).toBe("Waiting: Waiting for ci");
    expect(told({ status: "waiting", detail: "approve" }, [question("a")])).toBe(
      "Needs you: Asks: Ship?",
    );
    expect(told({ status: "paused", detail: "build: exit 1\n  at build.ts" })).toBe(
      "Paused: build: exit 1",
    );
    expect(told({ status: "completed", endedAt: at(1), result: { merged: "ba6ac73" } })).toBe(
      "Done: merged: ba6ac73",
    );
    expect(told({ status: "cancelled", endedAt: at(1), detail: "superseded" })).toBe(
      "Cancelled: superseded",
    );
  });

  it("says a run needs you while a run it invoked asks, whatever else it is at", () => {
    const told = (fields: Partial<WorkflowRun>) => {
      const groups = groupWorkflowRuns(
        [],
        [
          run("parent", fields),
          run("child", { workflow: "check", status: "waiting", parentRunId: "parent" }),
        ],
        [question("child")],
      );
      const parent = groups.needsYou[0]!;
      return `${workflowRunState(parent).word}: ${workflowRunNow(parent)}`;
    };
    for (const detail of ["agent review", "sleep night", "queue builders"]) {
      expect(told({ status: "waiting", detail })).toBe("Needs you: child: Asks: Ship?");
    }
    expect(told({ status: "running" })).toBe("Needs you: child: Asks: Ship?");
  });

  it("sorts runs into what waits on a person, what is under way, and everything", () => {
    const groups = groupWorkflowRuns(
      [],
      [
        run("old", { status: "completed", endedAt: at(1), updatedAt: at(1) }),
        run("busy", { updatedAt: at(2) }),
        run("stuck", { status: "paused", updatedAt: at(3) }),
        run("new", { status: "completed", endedAt: at(4), updatedAt: at(4) }),
      ],
      [],
    );
    const lists = workflowRunLists(groups);
    const ids = (nodes: ReadonlyArray<{ readonly run: WorkflowRun }>) =>
      nodes.map((node) => node.run.runId);
    expect(ids(lists["needs-you"])).toEqual(["stuck"]);
    expect(ids(lists.running)).toEqual(["busy"]);
    expect(ids(lists.all)).toEqual(["stuck", "busy", "new", "old"]);
    expect(defaultWorkflowListTab(groups)).toBe("needs-you");
    expect(defaultWorkflowListTab(groupWorkflowRuns([], [run("busy")], []))).toBe("running");
    expect(
      defaultWorkflowListTab(
        groupWorkflowRuns([], [run("old", { status: "completed", endedAt: at(1) })], []),
      ),
    ).toBe("all");
    const invoked = workflowRunLists(
      groupWorkflowRuns(
        [],
        [run("parent"), run("child", { workflow: "check", parentRunId: "parent" }), run("other")],
        [],
      ),
    ).all;
    expect(ids(invoked.filter((node) => workflowRunInvolves(node, "check")))).toEqual(["parent"]);
  });
});

describe("applyWorkflowRunsUpdate", () => {
  it("keeps the list a fresh snapshot would show, newest run and oldest question first", () => {
    const first = applyWorkflowRunsUpdate(undefined, {
      workflows: [],
      runs: [run("c", { startedAt: at(3) }), run("b", { startedAt: at(2) }), run("a")],
      questions: [question("b"), question("c")],
    });
    const later = { ...question("d"), askedAt: at(2) };
    const next = applyWorkflowRunsUpdate(first, {
      _tag: "changed",
      runs: [run("b", { startedAt: at(2), status: "completed" }), run("d", { startedAt: at(4) })],
      removed: ["a"],
      questions: [later, question("c", { title: "Ship now?" })],
      closed: [{ runId: "b", name: "approve" }],
    });
    expect(next.runs.map((entry) => [entry.runId, entry.status])).toEqual([
      ["d", "running"],
      ["c", "running"],
      ["b", "completed"],
    ]);
    expect(next.questions).toEqual([question("c", { title: "Ship now?" }), later]);
  });
});

describe("workflowChip", () => {
  it("keeps combining marks and joined emoji whole", () => {
    expect(workflowChip("e\u0301clair build").letters).toBe("E\u0301B");
    expect(workflowChip("\u{1F469}\u200D\u{1F4BB}").letters).toBe("\u{1F469}\u200D\u{1F4BB}");
  });

  it("reads only the start of a name with a long run of combining marks", () => {
    expect([...workflowChip(`a${"\u0301".repeat(12_000)}!`).letters]).toHaveLength(32);
  });
});

describe("workflowRunRefreshKey", () => {
  it("reads an ended run again only when it changes, and one under way on any change", () => {
    const snapshot = (runs: ReadonlyArray<WorkflowRun>) => ({ workflows: [], runs, questions: [] });
    const ended = run("old", { endedAt: at(5), updatedAt: at(5) });
    const before = snapshot([ended, run("busy", { updatedAt: at(6) })]);
    const after = snapshot([ended, run("busy", { updatedAt: at(7) })]);
    expect(workflowRunRefreshKey(before, "old")).toBe(workflowRunRefreshKey(after, "old"));
    expect(workflowRunRefreshKey(before, "busy")).not.toBe(workflowRunRefreshKey(after, "busy"));
  });

  it("reads an ended run the list leaves out again while one of its steps can still change", () => {
    const list = { workflows: [], runs: [], questions: [] };
    const isFinal = (fields: Partial<WorkflowStep>, ended: Partial<WorkflowRun> = {}) =>
      isWorkflowRunFinal(
        {
          run: run("old", { endedAt: at(5), updatedAt: at(5), ...ended }),
          steps: [step("study", "agent", at(0), at(5), fields)],
        },
        workflowRunRefreshKey(list, "old"),
      );
    expect(isFinal({ status: "failed" })).toBe(true);
    expect(isFinal({ status: "running" })).toBe(false);
    expect(isFinal({ status: "failed", failure: { code: "mayStillWork" } })).toBe(false);
    // A start without an answer: cancelling its run asks its machine, and then the step changes.
    const maybeStarted = { status: "failed", failure: { code: "maybeStarted" } } as const;
    expect(isFinal(maybeStarted, { status: "cancelled" })).toBe(false);
    expect(isFinal(maybeStarted, { status: "stopped" })).toBe(true);
    expect(isFinal({}, { endedAt: null })).toBe(false);
  });
});

describe("workflowAgentSummary", () => {
  it("tells an agent's words apart from the facts of its result", () => {
    expect(workflowAgentSummary({ result: "Fixed in one line.", said: null })).toEqual({
      said: "Fixed in one line.",
      facts: [],
    });
    expect(
      workflowAgentSummary({
        said: "Reproduced on main.",
        result: { kind: "bug", reproduced: true, surfaces: ["web", "desktop"], prUrl: null },
      }),
    ).toEqual({
      said: "Reproduced on main.",
      facts: [
        { label: "kind", value: "bug" },
        { label: "reproduced", value: "yes" },
        { label: "surfaces", value: "web, desktop" },
      ],
    });
  });
});

describe("workflowSaidStart", () => {
  it("cuts at a paragraph whatever the line endings", () => {
    const first = "Reproduced on main.";
    const rest = "The fix normalizes line endings before it splits the reply.";
    expect(workflowSaidStart(`${first}\n\n${rest}`, 30)).toBe(first);
    expect(workflowSaidStart(`${first}\r\n\r\n${rest}`, 30)).toBe(first);
    expect(workflowSaidStart(`${first}\r\r${rest}`, 30)).toBe(first);
  });
});

describe("buildWorkflowTimeline", () => {
  it("keeps the beats of a run and folds the bookkeeping between them", () => {
    const parent = run("r", { startedAt: at(0), endedAt: at(10) });
    const child = run("c", { parentRunId: "r", parentStep: "check", title: "Check web" });
    const timeline = buildWorkflowTimeline({
      run: parent,
      children: [child],
      questions: [],
      nowMs: Date.parse(at(10)),
      steps: [
        step("load", "step", at(0), at(0)),
        step("switch", "step", at(0), at(0)),
        step("triage", "agent", at(0), at(3), { threadId: "t1" }),
        // Two reviews at once.
        step("review-a", "agent", at(3), at(5)),
        step("review-b", "agent", at(3), at(6)),
        step("record", "step", at(6), at(6)),
        step("check/start", "step", at(6), at(6)),
        step("check", "wait", at(6), at(8)),
        step("build", "step", at(8), at(9)),
        step("publish", "step", at(9), at(9), { status: "failed", detail: "503" }),
      ],
    });
    expect(
      timeline.rows.map((row) =>
        row.kind === "quick"
          ? `quick:${row.steps.map((quick) => quick.name).join(",")}`
          : `${row.kind}:${row.name}${row.parallel ? ":parallel" : ""}`,
      ),
    ).toEqual([
      "quick:load,switch",
      "agent:triage",
      "agent:review-a:parallel",
      "agent:review-b:parallel",
      "quick:record",
      // The step that started the invoked run is told by the wait for it.
      "run:check",
      // A plain step that took a minute is a beat; so is one that failed in no time.
      "step:build",
      "step:publish",
    ]);
    const invoked = timeline.rows.find((row) => row.kind === "run");
    expect(invoked?.kind === "run" ? invoked.childRun?.title : null).toBe("Check web");
    // Read as a feed, the two reviews are one row, and the path has a stop per row that matters.
    const feed = buildWorkflowFeed(timeline);
    expect(
      feed.map((row) =>
        row.kind === "together"
          ? row.beats.map((beat) => beat.name).join("+")
          : row.kind === "quick"
            ? "quick"
            : row.name,
      ),
    ).toEqual(["quick", "triage", "review-a+review-b", "quick", "check", "build", "publish"]);
    // The flow opens where the run needs someone, then where it failed, then on how it ended.
    const focus = (status: WorkflowRun["status"], questions: ReadonlyArray<string> = []) =>
      workflowFlowFocus({ rows: feed, status, ended: status === "completed", questions });
    expect(focus("waiting", ["approve"])).toBe("question:approve");
    expect(focus("paused")).toBe("step:publish");
    expect(focus("completed")).toBe("end");
    expect(focus("running")).toBe("step:publish");
    expect(workflowPausedBeat(feed, "paused")?.name).toBe("publish");
    // A failure the workflow caught, with the run going on after it, is not where it paused.
    const caught = buildWorkflowFeed(
      buildWorkflowTimeline({
        run: run("r", { startedAt: at(0) }),
        children: [],
        questions: [],
        nowMs: Date.parse(at(10)),
        steps: [
          step("lint", "agent", at(0), at(2), { status: "failed", detail: "timed out" }),
          step("build", "agent", at(2), at(4)),
        ],
      }),
    );
    expect(workflowPausedBeat(caught, "paused")).toBeNull();
    expect(workflowFlowFocus({ rows: caught, status: "paused", ended: false, questions: [] })).toBe(
      "pause",
    );
  });

  it("says which steps a run was cut off in, and leaves those that still wait", () => {
    const cutOff = { status: "paused", detail: WORKFLOW_RUN_CUT_OFF, updatedAt: at(5) } as const;
    const under = (name: string, kind: WorkflowStep["kind"], detail: string | null = null) =>
      step(name, kind, at(1), null, { detail });
    const { rows } = buildWorkflowTimeline({
      run: run("r", { startedAt: at(0), ...cutOff }),
      children: [],
      questions: [{ name: "open" }],
      nowMs: Date.parse(at(59)),
      steps: [
        step("done", "agent", at(0), at(1)),
        under("write", "step"),
        under("study", "agent"),
        under("answered", "ask"),
        under("open", "ask"),
        under("nap over", "sleep", at(4)),
        under("nap", "sleep", at(30)),
        under("reply", "wait"),
        under("place", "queue"),
      ],
    });
    const cut = rows.flatMap((row) => (row.kind !== "quick" && row.status === "cut" ? [row] : []));
    expect(cut.map(({ name }) => name)).toEqual(["write", "study", "answered", "nap over"]);
    // An answer is kept: it is not said to be cut off.
    expect(cut.map((beat) => workflowStepCutText(beat))).toEqual([
      "cut off",
      "cut off",
      "goes on once resumed",
      "goes on once resumed",
    ]);
    // Its time stopped with the run.
    expect(cut[0]?.endMs).toBe(Date.parse(at(5)));
    const stillUnder = rows.filter((row) => row.kind !== "quick" && row.status === "running");
    expect(stillUnder).toHaveLength(4);
  });
});

describe("workflowPauseNote", () => {
  it("says what may have been written before a run is resumed", () => {
    const text = (failure: Parameters<typeof workflowPauseNote>[0]) =>
      workflowPauseNote(failure)?.text ?? null;
    const lost = { code: "unavailable", service: "github", unsure: true };
    expect(text(undefined)).toBeNull();
    expect(text({ code: "unavailable", service: "github" })).toBeNull();
    expect(text(lost)).toContain("Look in GitHub before you resume");
    expect(text({ ...lost, checkable: true })).toContain("Yunoo checks first");
    expect(text({ ...lost, checkable: true, repeats: true })).toContain(
      "the same change is made again",
    );
    expect(text({ code: "failed", unsure: true })).toContain("Look in the service before");
  });

  it("sends to the machine where the step may already be running, without saying agent or bot", () => {
    expect(workflowPauseNote({ code: "maybeStarted", name: "Mac", unsure: true })).toMatchObject({
      outcome: "This step may already be running on Mac.",
      text: "Look on Mac before you resume, and stop the work there if it is under way: resuming can start it a second time.",
      isDoubt: true,
      choices: null,
    });
  });

  it("says what resuming does after a restart of the step's machine", () => {
    const note = (code: string, unsure?: true) =>
      workflowPauseNote({ code, name: "Mac", ...(unsure ? { unsure } : {}) });
    expect(note("agentCut")).toMatchObject({
      outcome: "Mac restarted and cut this step short.",
      text: expect.stringContaining("goes on in the same thread"),
      isDoubt: false,
    });
    expect(note("agentMachineOff")).toMatchObject({
      outcome: expect.stringContaining("may still be running there"),
      text: "Look on Mac before you resume. Resuming then waits for Mac again.",
      isDoubt: false,
    });
    expect(
      workflowPauseNote({ code: "agentMachineOff", name: "Mac", notConfirmed: true }),
    ).toMatchObject({
      outcome:
        "Mac could not be reached for more than 7 days in all, and has not confirmed that the agent got its instructions.",
      text: "Resuming waits for Mac again.",
      isDoubt: false,
    });
    // These start over, which a person allows only once they have read it.
    for (const code of ["agentThreadGone", "agentThreadMoved"]) {
      expect(note(code, true)).toMatchObject({
        outcome: expect.stringContaining("Mac"),
        text: expect.stringContaining("starts this step over in a new thread"),
        isDoubt: true,
      });
    }
  });

  it("names the machine in the line of a failed step, not a service that did not answer", () => {
    const problem = (code: string, notAsked?: boolean) =>
      workflowBeatProblem({
        failure: { code, name: "Mac", unsure: true, notAsked },
        detail: "what the server says",
      } as WorkflowBeat);
    expect(problem("maybeStarted")).toBe("This step may already be running on Mac.");
    expect(problem("mayStillWork")).toMatch(
      /^Mac has not confirmed that this step stopped, so it may still be running there\./,
    );
    const toLookAt = problem("mayStillWork", true);
    expect(toLookAt).toMatch(/^This step may still be running on Mac\. .* Open that thread on Mac/);
    expect(toLookAt).not.toContain("asks again");
  });

  it("offers to take a step as done only when nothing can tell and nothing needs it", () => {
    const lost = { code: "unavailable", service: "github", unsure: true };
    const choicesOf = (failure: Parameters<typeof workflowPauseNote>[0]) =>
      workflowPauseNote(failure)?.choices;
    expect(workflowPauseNote({ ...lost, skippable: true })).toMatchObject({
      text: expect.stringMatching(/Look in GitHub: if it is already done, go on without/),
      choices: { done: "It is already done, go on", again: "Do the step again" },
    });
    expect(choicesOf(lost)).toBeNull();
    expect(choicesOf({ ...lost, skippable: true, checkable: true })).toBeNull();
    expect(choicesOf({ code: "refused", skippable: true })).toBeNull();
  });

  it("says a refusal with the service's words, and without them", () => {
    const refused = { code: "refused", service: "jira" };
    expect(workflowPauseNote({ ...refused, said: "No." })).toEqual({
      outcome: "Jira refused this step, and nothing was written.",
      text: expect.stringMatching(/^Jira refused this step, and nothing was written\./),
      said: "Jira says: “No.”",
      isDoubt: false,
      choices: null,
    });
    expect(workflowPauseNote(refused)?.said).toBeNull();
  });

  it("says where a step can be corrected, except where it is", () => {
    const elsewhere = /open this run from its automation, on a computer\.$/;
    const refused = { code: "refused", service: "linear", fixable: true };
    const gone = { code: "missingItem", service: "linear", fixable: true };
    expect(workflowPauseNote(refused)?.text).toMatch(elsewhere);
    // Its error says why it stopped: the note only adds what to do.
    expect(workflowPauseNote(gone)).toMatchObject({
      outcome: null,
      text: expect.stringMatching(elsewhere),
    });
    const here = { correctsHere: true };
    expect(workflowPauseNote(refused, undefined, here)?.text).toBe(
      "Linear refused this step, and nothing was written.",
    );
    expect(workflowPauseNote(gone, undefined, here)).toBeNull();
  });
});

describe("workflowBeatProblem", () => {
  it("says that a step was cancelled in the screen's own words", () => {
    // The server's word is "cancelled"; this one is a message the screen translates.
    expect(workflowBeatProblem({ detail: "cancelled" } as WorkflowBeat)).toBe("Cancelled");
  });

  it("says why a step failed: what became of its write, else its error", () => {
    const problem = (failure?: { code: string; service?: string; unsure?: boolean }) =>
      workflowBeatProblem({ detail: "createComment failed", failure } as WorkflowBeat);
    expect(problem({ code: "refused", service: "linear" })).toBe(
      "Linear refused this step, and nothing was written.",
    );
    expect(problem({ code: "failed", unsure: true })).toBe(
      "The service did not say whether this went through.",
    );
    expect(problem({ code: "failed" })).toBe("createComment failed");
    expect(problem()).toBe("createComment failed");
  });
});

describe("workflowRunNow", () => {
  it("says of a paused run what became of its write, and else its error", () => {
    const paused = (failure?: { code: string; service?: string; unsure?: boolean }) =>
      workflowRunNow({
        run: run("r", {
          status: "paused",
          detail: "createComment failed",
          progress: { done: 0, failed: 1, step: null, ...(failure && { failure }) },
        }),
        children: [],
        questions: [],
      });
    expect(paused({ code: "unavailable", service: "linear", unsure: true })).toBe(
      "Linear did not say whether this went through.",
    );
    expect(paused({ code: "refused", service: "linear" })).toBe(
      "Linear refused this step, and nothing was written.",
    );
    expect(paused({ code: "unavailable", service: "linear" })).toBe("createComment failed");
    expect(paused()).toBe("createComment failed");
  });

  it("says in the reader's language that a run was cut off", () => {
    const cut = run("r", { status: "paused", detail: WORKFLOW_RUN_CUT_OFF });
    const french = (() => "En français") as unknown as M;
    const now = workflowRunNow({ run: cut, children: [], questions: [] }, french);
    expect(now).toBe("En français");
  });
});

describe("isWorkflowAtWork", () => {
  it("is false while a run waits for a person, a delay, its turn or a machine", () => {
    const waits = (detail: string | null, startsWorkflow = false) =>
      isWorkflowAtWork({ status: "waiting", detail }, startsWorkflow);
    expect(isWorkflowAtWork({ status: "running", detail: null }, false)).toBe(true);
    expect(isWorkflowAtWork({ status: "paused", detail: "agent study" }, false)).toBe(false);
    expect(waits("agent study")).toBe(true);
    for (const detail of ["ok", "asks ok", "sleep rest", "queue bots", "away study\nMac"]) {
      expect(waits(detail)).toBe(false);
    }
    // The workflow a step runs goes on by itself, once it has its turn.
    expect(waits("ship", true)).toBe(true);
    expect(waits("queue bots", true)).toBe(false);
  });
});

describe("workflowRunToAct", () => {
  const paused = run("r", { status: "paused", updatedAt: at(5) });
  it("knows a pause only from the steps read at that very pause, or a later one", () => {
    expect(workflowRunToAct(paused, { ...paused })).toEqual({ run: paused, isPauseKnown: true });
    const later = { ...paused, updatedAt: at(9) };
    expect(workflowRunToAct(paused, later)).toEqual({ run: later, isPauseKnown: true });
    const before = run("r", { status: "running", updatedAt: at(3) });
    for (const read of [null, before, { ...paused, updatedAt: at(3) }]) {
      expect(workflowRunToAct(paused, read)).toEqual({ run: paused, isPauseKnown: false });
    }
    const wentOn = run("r", { status: "running", updatedAt: at(9) });
    expect(workflowRunToAct(paused, wentOn)).toEqual({ run: wentOn, isPauseKnown: false });
  });

  it("says as it resumes whether the doubt was shown", () => {
    const doubt = workflowPauseNote({ code: "unavailable", service: "linear", unsure: true });
    const refused = workflowPauseNote({ code: "refused", service: "linear" });
    const input = { runId: "r", pausedAt: at(5) };
    expect(workflowResumeInput(paused, doubt, false)).toEqual({ ...input, isDoubtShown: true });
    for (const note of [refused, null]) {
      expect(workflowResumeInput(paused, note, false)).toEqual({ ...input, isDoubtShown: false });
    }
  });
});

describe("workflowNotDoneText", () => {
  it("says why nothing was done, and nothing of another failure", () => {
    const doubt = new WorkflowDoubtError({ pausedAt: at(5) });
    expect(workflowNotDoneText("resume", doubt)).toMatch(/^This step may already be done/);
    const movedOn = new WorkflowMovedOnError({});
    expect(workflowNotDoneText("stop", movedOn)).toMatch(/so it was not stopped/);
    expect(workflowNotDoneText("close", movedOn)).toMatch(/^This step was closed already/);
    for (const starting of [
      new WorkflowStepStartingError({}),
      new AutomationRunError({ problem: "In English.", code: "stepStarting" }),
    ]) {
      expect(workflowNotDoneText("close", starting)).toMatch(/Try again in a minute\.$/);
    }
    expect(workflowNotDoneText("close", new AutomationRunError({ problem: "No." }))).toBeNull();
    expect(workflowNotDoneText("resume", new Error("No answer."))).toBeNull();
  });

  it("tells the server's no from an answer that never came", () => {
    expect(isWorkflowRefusal(new WorkflowRequestError({ message: "no" }))).toBe(true);
    expect(isWorkflowRefusal(new WorkflowDoubtError({ pausedAt: at(5) }))).toBe(true);
    expect(isWorkflowRefusal(new Error("No answer."))).toBe(false);
  });
});

describe("stuckRunsText", () => {
  it("counts them, and tells what they do to new runs only while new ones come", () => {
    const stuck = (count: number, holds?: string, enabled = true) =>
      stuckRunsText({
        enabled,
        stuckRuns: {
          runIds: Array.from({ length: count }, (_, index) => `r${index}`),
          ...(holds === undefined ? {} : { holds }),
        },
      });
    expect(stuckRunsText({ enabled: true })).toBeNull();
    expect(stuck(0)).toBeNull();
    const one = "1 run is stuck: the older version it follows can no longer run.";
    expect(stuck(1)).toBe(one);
    expect(stuck(1, "queue")).toBe(`${one} Meanwhile, new runs wait.`);
    expect(stuck(2, "skip")).toBe(
      "2 runs are stuck: the older version they follow can no longer run. Meanwhile, new starts are skipped.",
    );
    expect(stuck(1, "queue", false)).toBe(one);
    // A newer server may do something else with new runs: nothing is promised.
    expect(stuck(1, "merge")).toBe(one);
  });
});

describe("workflowRunShown", () => {
  it("names the pause on screen, and none for a run at work", () => {
    const paused = run("r", { status: "paused", updatedAt: at(5) });
    expect(workflowRunShown(paused)).toEqual({ runId: "r", pausedAt: at(5) });
    expect(workflowRunShown(run("r", { status: "running" }))).toEqual({ runId: "r" });
  });
});

describe("workflowRunChildren", () => {
  it("keeps invoked runs the list has dropped, and prefers the list's live copy", () => {
    const parent = run("r", { status: "completed", endedAt: at(5) });
    const old = run("old", { parentRunId: "r", parentStep: "a", status: "completed" });
    const stale = run("now", { parentRunId: "r", parentStep: "b", status: "running" });
    const live = { ...stale, status: "completed" as const };
    const [node] = allWorkflowRunNodes(groupWorkflowRuns([], [parent, live], []));
    expect(
      workflowRunChildren(node!, { children: [old, stale] }).map(
        (child) => `${child.runId}:${child.status}`,
      ),
    ).toEqual(["old:completed", "now:completed"]);
  });
});

describe("readWorkflowQuestion", () => {
  it("reads the title, the choices and the body, and drops parts of another shape", () => {
    expect(
      readWorkflowQuestion(
        question("r", { title: "Ship it?", choices: ["yes", 2], data: { body: "Diff is small." } }),
      ),
    ).toEqual({
      title: "Ship it?",
      choices: [{ value: "yes", description: null, requireReason: false }],
      body: "Diff is small.",
      links: [],
    });
    expect(readWorkflowQuestion(question("r", null))).toEqual({
      title: "approve",
      choices: [],
      body: null,
      links: [],
    });
  });

  it("reads what each choice does, which need a reason, and the links that open on the web even where URL.parse is missing", () => {
    const parse = URL.parse;
    Reflect.deleteProperty(URL, "parse");
    try {
      expect(
        readWorkflowQuestion(
          question("r", {
            title: "Build this?",
            choices: ["Yes", "No"],
            choiceDetails: [{ value: "No", description: "It is closed", requireReason: true }],
            links: [
              { label: "The request", url: "https://example.com/1" },
              { label: "Script", url: "javascript:alert(1)" },
              { label: "Broken", url: "not a url" },
              { label: " ", url: "https://example.com/2" },
            ],
          }),
        ),
      ).toEqual({
        title: "Build this?",
        choices: [
          { value: "Yes", description: null, requireReason: false },
          { value: "No", description: "It is closed", requireReason: true },
        ],
        body: null,
        links: [{ label: "The request", url: "https://example.com/1" }],
      });
    } finally {
      URL.parse = parse;
    }
  });
});

describe("workflowOneLine", () => {
  it("reads a reply's first sentence as plain words", () => {
    expect(workflowOneLine("## Done\n\nI added `clamp` next to **sum**. Tests pass.")).toBe(
      "I added clamp next to sum.",
    );
    expect(workflowOneLine("- See [the issue](https://x.test/2) first")).toBe(
      "See the issue first",
    );
    expect(workflowOneLine("See [the issue](https://example.com/file(test)). Fixed.")).toBe(
      "See the issue.",
    );
    expect(
      workflowOneLine(
        'Check [docs](<https://example.com/a(b)>) and [fn](https://example.com/foo(bar(1)) "title"). Next.',
      ),
    ).toBe("Check docs and fn.");
    expect(workflowOneLine("_italic_ __bold__ *italic* **bold** (_nested_) **yes**_now_.")).toBe(
      "italic bold italic bold (nested) yesnow.",
    );
    expect(workflowOneLine("Fixed **`foo_bar`** and _see `x`_ now.")).toBe(
      "Fixed foo_bar and see x now.",
    );
    expect(workflowOneLine("#4512 is merged.\nTests pass.")).toBe("#4512 is merged.");
    expect(workflowOneLine("Ran `vp test run a.ts b.ts` and `echo hi! done` once. More.")).toBe(
      "Ran vp test run a.ts b.ts and echo hi! done once.",
    );
    expect(workflowOneLine("> ## Summary\n\nAll good.")).toBe("All good.");
    expect(workflowOneLine("####### Seven hashes.\nok.")).toBe("####### Seven hashes.");
    expect(workflowOneLine("我修复了这个错误。测试全部通过。")).toBe("我修复了这个错误。");
    expect(workflowOneLine("「修正しました。」テストも通ります。")).toBe("「修正しました。」");
    expect(workflowOneLine('I set the flag to "on." Tests pass.')).toBe('I set the flag to "on."');
    expect(workflowOneLine("He asked “Why?” She smiled.")).toBe("He asked “Why?”");
    expect(workflowOneLine("Renamed it to ‘draft.’ Tests pass.")).toBe("Renamed it to ‘draft.’");
  });
});

it("says that a paused workflow holds up a step, in an automation's run only", () => {
  const pausedBelow = [{ step: "ship", workflow: "build", runId: "run-2" }];
  const automation = run("run-1", { workflow: "automation:1", status: "waiting" });
  expect(stepPausedText({ run: automation, pausedBelow }, "ship")).toBe(
    "The workflow “build”, started by this step, is paused. The automation goes on once it is resumed.",
  );
  const two = [...pausedBelow, { step: "ship", workflow: "notes", runId: "run-3" }];
  expect(stepPausedText({ run: automation, pausedBelow: two }, "ship")).toBe(
    [
      "The workflow “build”, started by this step, is paused.",
      "The workflow “notes”, started by this step, is paused.",
      "The automation goes on once they are resumed.",
    ].join("\n"),
  );
  expect(stepPausedText({ run: automation, pausedBelow }, "say")).toBeNull();
  expect(stepPausedText({ run: automation }, "ship")).toBeNull();
  expect(stepPausedText({ run: run("run-1"), pausedBelow }, "ship")).toBeNull();
});

describe("withAsksBelow", () => {
  const question = { name: "go", request: { title: "Go?" }, askedAt: at(1), thread: null };
  const automation = run("top", { workflow: "automation:1", status: "waiting" });
  const detail = { run: automation, steps: [], references: [] };
  const child = run("child", { status: "waiting", parentRunId: "top", parentStep: "ship" });
  const deep = run("deep", {
    workflow: "build",
    status: "waiting",
    detail: "go",
    parentRunId: "child",
    parentStep: "built",
  });

  it("finds the runs that ask, at any depth, with the step of the run that waits for them", () => {
    const live = { runs: [deep, child, automation], questions: [{ ...question, runId: "deep" }] };
    const asked = withAsksBelow(detail, live);
    expect(asked.asksBelow).toEqual([{ step: "ship", workflow: "build", runId: "deep" }]);
    expect(stepAsksLines(asked, "ship")).toEqual([
      {
        runId: "deep",
        text: "The workflow “build”, started by this step, is waiting for your answer.",
      },
    ]);
    expect(stepAsksLines(asked, "other")).toEqual([]);
    // Two questions of one run lead to the same place.
    const twice = [...live.questions, { ...question, runId: "deep", name: "more" }];
    expect(withAsksBelow(detail, { ...live, questions: twice }).asksBelow).toHaveLength(1);
  });

  it("counts an agent that asks in its thread, and nothing else that waits", () => {
    const asking = { ...child, detail: "asks look" };
    expect(withAsksBelow(detail, { runs: [asking], questions: [] }).asksBelow).toEqual([
      { step: "ship", workflow: "release", runId: "child" },
    ]);
    for (const [each, questions] of [
      [{ ...child, detail: "agent look" }, []],
      [{ ...child, parentRunId: "elsewhere" }, [{ ...question, runId: "child" }]],
      [{ ...child, status: "cancelled", endedAt: at(2) }, [{ ...question, runId: "child" }]],
      // The one between is not listed: which step waits is not known.
      [deep, [{ ...question, runId: "deep" }]],
    ] as const) {
      expect(withAsksBelow(detail, { runs: [each], questions })).toBe(detail);
    }
    expect(withAsksBelow(detail, null)).toBe(detail);
    const over = { ...detail, run: { ...automation, endedAt: at(3) } };
    expect(withAsksBelow(over, { runs: [asking], questions: [] })).toBe(over);
  });
});

describe("workflowMisfitText", () => {
  const told = (missing: Array<string>, wrong: Array<string>, takes: Array<string>) =>
    workflowMisfitText({ code: "badPayload", name: "report", misfit: { missing, wrong, takes } });
  const START = "The workflow “report” was not started: it does not take what this step gives it.";
  const NEXT =
    "To go on with this run, change the workflow, then resume. For the next runs, correct the step and apply the change.";

  it("names the fields at fault, and tells a wrong shape apart", () => {
    expect(told(["title", "by.login"], ["count"], [])).toBe(
      `${START} It gets nothing for “title”, “by.login”. It cannot use what it gets for “count”. ${NEXT}`,
    );
    expect(told([], [], ["title"])).toBe(
      `${START} It needs JSON with its own fields: “title”. ${NEXT}`,
    );
    expect(workflowMisfitText({ code: "badPayload", name: "report" })).toBe(`${START} ${NEXT}`);
  });
});

describe("codeWorkflows", () => {
  const summary = (name: string) => ({ name, version: 1, triggers: [] });

  it("lists the workflows written in code by name, with their latest run and what waits", () => {
    const question = {
      runId: "old",
      name: "ship",
      request: { title: "Ship?" },
      askedAt: at(1),
      thread: null,
    };
    const listed = codeWorkflows({
      workflows: [summary("release"), summary("automation:1"), summary("digest"), summary("new")],
      runs: [
        run("skip", { status: "skipped", startedAt: at(9), endedAt: at(9) }),
        run("last", { status: "completed", startedAt: at(5), endedAt: at(6) }),
        run("old", { status: "waiting", startedAt: at(1) }),
        run("quiet", { workflow: "digest", status: "skipped", endedAt: at(2) }),
        run("auto", { workflow: "automation:1", status: "paused" }),
      ],
      questions: [question],
    });
    expect(
      listed.map(({ workflow, latest, needsYou, hasRun }) => [
        workflow.name,
        latest?.run.runId,
        needsYou?.run.runId,
        hasRun,
      ]),
    ).toEqual([
      ["digest", undefined, undefined, true],
      ["new", undefined, undefined, false],
      ["release", "last", "old", true],
    ]);
  });

  it("takes a run another one started, and says it waits when a run below it does", () => {
    const [build, release] = codeWorkflows({
      workflows: [summary("release"), summary("build")],
      runs: [
        run("child", { workflow: "build", status: "paused", parentRunId: "top", startedAt: at(2) }),
        run("top", { status: "waiting", startedAt: at(1) }),
      ],
      questions: [],
    });
    expect([build?.latest?.run.runId, build?.needsYou?.run.runId]).toEqual(["child", "child"]);
    expect([release?.latest?.run.runId, release?.needsYou?.run.runId]).toEqual(["top", "top"]);
  });

  it("keeps those no file defines any more, by the runs they left", () => {
    const listed = codeWorkflows({
      workflows: [summary("release")],
      runs: [
        run("r", { status: "completed" }),
        run("old", { workflow: "retired", status: "waiting" }),
        run("auto", { workflow: "automation:1" }),
      ],
      questions: [question("old")],
    });
    expect(
      listed.map(({ isLoaded, needsYou, workflow }) => [
        workflow.name,
        isLoaded,
        needsYou?.run.runId,
      ]),
    ).toEqual([
      ["release", true, undefined],
      ["retired", false, "old"],
    ]);
  });

  it("gives what they ask without the automations' own, and the run below that asks", () => {
    const snapshot = {
      workflows: [summary("release"), summary("build")],
      runs: [
        run("top", { status: "waiting" }),
        run("child", { workflow: "build", status: "waiting", parentRunId: "top" }),
        run("auto", { workflow: "automation:1", status: "waiting" }),
      ],
      questions: [question("child"), question("auto"), question("unlisted")],
    };
    expect(codeWorkflowQuestions(snapshot).map((asked) => asked.run.runId)).toEqual(["child"]);
    const [, release] = codeWorkflows(snapshot);
    expect(workflowRunAsking(release!.needsYou!)?.run.runId).toBe("child");
    const paused = { run: run("p", { status: "paused" }), children: [], questions: [] };
    expect(workflowRunAsking(paused)).toBeUndefined();
  });
});

it("says what a run is about, and never by the trigger that started it", () => {
  const run = (title: string, subject?: string): WorkflowRun => ({
    runId: "r",
    workflow: "triage",
    version: 1,
    title,
    status: "completed",
    detail: null,
    result: null,
    pauses: 0,
    retired: false,
    resumesAt: null,
    parentRunId: null,
    parentStep: null,
    startedAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
    endedAt: "2026-12-20T09:00:00.000Z",
    ...(subject === undefined
      ? {}
      : { subject: { kind: "issue", key: "1", address: null, title: subject, url: null } }),
  });
  expect(workflowRunAbout(run("Triage of #12"))).toBe("Triage of #12");
  expect(workflowRunAbout(run("triage nightly"))).toBe("triage nightly");
  expect(workflowRunAbout(run("triage"))).toBeNull();
  expect(
    workflowRunAbout(run("triage trigger:triage/every:60000:2026-12-20T09:00:00.000Z")),
  ).toBeNull();
  expect(workflowRunAbout(run("triage hook:h1:42"))).toBeNull();
  expect(workflowRunAbout(run("triage trigger:triage/issues:https://x/1", "Empty CSV"))).toBe(
    "Empty CSV",
  );
  expect(workflowRunAbout(run("triage trigger:triage/issues:https://x/1", ""))).toBeNull();
});

it("says of an answer to a run that cannot go on whether to wait or to stop it", () => {
  const refused = (why: { isLoading?: boolean; isStuck?: boolean; isAnswered?: boolean }) =>
    workflowAnswerHeldText(new WorkflowRequestError({ message: "Not taken.", ...why }));
  expect(refused({ isLoading: true })).toMatch(/not loaded yet\. Answer again in a moment\.$/);
  expect(refused({ isStuck: true })).toMatch(/The question stays open: .* or stop the run\.$/);
  expect(refused({ isAnswered: true })).toBeNull();
  // A server from before says none of it, and its own words are shown.
  expect(refused({})).toBeNull();
  const ofAutomation = (code: string) =>
    workflowAnswerHeldText(new AutomationRunError({ problem: "Not taken.", code }));
  expect(ofAutomation("notLoadedYet")).toMatch(/Answer again in a moment\.$/);
  expect(ofAutomation("cannotGoOn")).toBeNull();
});

it("knows a run cut off by what the server keeps of it, and leaves other reasons as they are", () => {
  const detail = WORKFLOW_RUN_CUT_OFF;
  // Runs are kept with these very words: with others, they would be shown in English for good.
  expect(detail).toBe(
    "Yunoo could not load the version of this workflow for a while, and this run was cut off. It does not go on by itself: resume it where it was, or stop it.",
  );
  expect(workflowPausedDetail(detail)).toMatch(/a step that was cut off is done again/);
  expect(isWorkflowRunCutOff({ status: "paused", detail })).toBe(true);
  expect(isWorkflowRunCutOff({ status: "cancelled", detail })).toBe(false);
  expect(isWorkflowRunCutOff({ status: "paused", detail: "A step failed." })).toBe(false);
  const french = (() => "En français") as unknown as M;
  expect(workflowPausedDetail(detail, french)).toBe("En français");
  expect(workflowPausedDetail("A step failed.", french)).toBe("A step failed.");
});
