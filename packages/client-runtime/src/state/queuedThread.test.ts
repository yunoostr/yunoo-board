import {
  EnvironmentId,
  type OrchestrationV2ThreadQueueHold,
  type OrchestrationV2ThreadShell,
  ProjectId,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type EnvironmentThreadShell, presentThreadShell } from "./models.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import {
  awaitableThreads,
  queuedThreadLinkLabel,
  queuedThreadSentence,
  queuedThreadTitle,
  queuedThreadView,
} from "./queuedThread.ts";

const environmentId = EnvironmentId.make("primary");
const id = (name: string) => ThreadId.make(name);

const thread = (
  name: string,
  fields: Partial<OrchestrationV2ThreadShell> = {},
  client: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell => ({
  ...presentThreadShell(environmentId, {
    ...v2ThreadShell,
    id: id(name),
    title: name,
    lineage: { rootThreadId: id(name), parentThreadId: null, relationshipToParent: null },
    ...fields,
  }),
  ...client,
});

const queued = (
  name: string,
  waitsFor: ReadonlyArray<string>,
  hold: OrchestrationV2ThreadQueueHold = { type: "threads", threadIds: waitsFor.map(id) },
  fields: Partial<OrchestrationV2ThreadShell> = {},
) =>
  thread(name, {
    queue: {
      queuedAt: "2026-12-28T10:00:00.000Z",
      waitsFor: waitsFor.map((other) => ({ threadId: id(other), title: other })),
      hold,
    },
    ...fields,
  });

const running = {
  latestRunId: RunId.make("run-1"),
  status: "running",
} satisfies Partial<OrchestrationV2ThreadShell>;
const asks = { hasPendingUserInput: true };
const bot = { name: "Basile" };

/** What the opened thread says, with where its blue button would lead. */
function says(
  opened: EnvironmentThreadShell,
  others: ReadonlyArray<EnvironmentThreadShell> = [],
): { readonly title: string; readonly sentence: string; readonly opens: string | null } {
  const { reason } = queuedThreadView(opened, [opened, ...others])!;
  return {
    title: queuedThreadTitle(reason),
    sentence: queuedThreadSentence(reason, bot),
    opens: "openThreadId" in reason ? reason.openThreadId : null,
  };
}

describe("why a queued thread has not started", () => {
  it.each<
    [string, EnvironmentThreadShell, ReadonlyArray<EnvironmentThreadShell>, ReturnType<typeof says>]
  >([
    [
      "waits for one thread",
      queued("Address", ["Accounts"]),
      [thread("Accounts", running)],
      { title: "Queued", sentence: "It starts by itself after “Accounts”.", opens: null },
    ],
    [
      "waits for two threads of three",
      queued("Address", ["Accounts", "Cart", "Photos"], {
        type: "threads",
        threadIds: [id("Cart"), id("Photos")],
      }),
      [thread("Cart", running), thread("Photos", running)],
      { title: "Queued", sentence: "It starts by itself after these 2 threads.", opens: null },
    ],
    [
      "waits for a place",
      queued("Address", ["Accounts"], { type: "place" }),
      [],
      {
        title: "Queued",
        sentence: "It waits for a place: Basile already works on 3 threads.",
        opens: null,
      },
    ],
    [
      "waits for a thread that failed",
      queued("Address", ["Photos"], {
        type: "blocked",
        blockers: [{ threadId: id("Photos"), reason: "failed" }],
      }),
      [thread("Photos", { ...running, status: "failed" })],
      {
        title: "Queued",
        sentence: "It will not start until “Photos” recovers from its failure.",
        opens: "Photos",
      },
    ],
    [
      "waits for a deleted thread",
      queued("Address", ["Photos"], {
        type: "blocked",
        blockers: [{ threadId: id("Photos"), reason: "deleted" }],
      }),
      [],
      {
        title: "Queued",
        sentence: "It will not start by itself: “Photos” was deleted.",
        opens: "Photos",
      },
    ],
    [
      "waits for a thread whose pull request was closed",
      queued("Address", ["Photos"], {
        type: "blocked",
        blockers: [{ threadId: id("Photos"), reason: "pull_request_closed" }],
      }),
      [thread("Photos")],
      {
        title: "Queued",
        sentence:
          "It will not start by itself: the pull request of “Photos” was closed without being merged.",
        opens: "Photos",
      },
    ],
    [
      "could not start",
      queued("Address", [], { type: "start_failed", message: "No such model" }),
      [],
      { title: "Could not start", sentence: "No such model", opens: null },
    ],
    [
      "was taken out of the queue",
      queued("Address", ["Accounts"], { type: "removed" }),
      [thread("Accounts", running, asks)],
      { title: "Out of the queue", sentence: "It will not start by itself.", opens: null },
    ],
    [
      "was settled before it started",
      queued("Address", [], { type: "place" }, { settledOverride: "settled" }),
      [],
      {
        title: "Queued",
        sentence: "It will not start by itself: it is settled.",
        opens: null,
      },
    ],
    [
      "waits for a thread that asks",
      queued("Address", ["Cart", "Payment"]),
      [thread("Cart", running), thread("Payment", running, asks)],
      {
        title: "Queued",
        sentence: "“Payment” is waiting for your answer.",
        opens: "Payment",
      },
    ],
    [
      "waits for a queued thread whose own awaited thread asks",
      queued("Address", ["Cart"]),
      [queued("Cart", ["Payment"]), thread("Payment", running, asks)],
      {
        title: "Queued",
        sentence: "“Payment” is waiting for your answer.",
        opens: "Payment",
      },
    ],
    [
      "waits for a thread that was taken out of the queue",
      queued("Address", ["Cart"]),
      [queued("Cart", [], { type: "removed" })],
      {
        title: "Queued",
        sentence: "It will not start by itself: “Cart” is out of the queue.",
        opens: "Cart",
      },
    ],
  ])("%s", (_, opened, others, expected) => {
    expect(says(opened, others)).toEqual(expected);
  });

  it("no longer cares for a question in an awaited thread that is done", () => {
    const opened = queued("Address", ["Accounts", "Cart"], {
      type: "threads",
      threadIds: [id("Cart")],
    });
    expect(says(opened, [thread("Accounts", {}, asks), thread("Cart", running)]).opens).toBeNull();
  });

  it("leads to the subagent that asks, not to the thread that launched it", () => {
    const subagent = thread(
      "Colors",
      {
        lineage: {
          rootThreadId: id("Payment"),
          parentThreadId: id("Payment"),
          relationshipToParent: "subagent",
        },
      },
      asks,
    );
    const payment = thread("Payment", running, { pendingSubagentRequest: "user_input" });
    expect(says(queued("Address", ["Payment"]), [payment, subagent])).toMatchObject({
      sentence: "“Payment” is waiting for your answer.",
      opens: "Colors",
    });
  });

  it("does not loop on threads that wait for each other", () => {
    expect(says(queued("Address", ["Cart"]), [queued("Cart", ["Address"])]).sentence).toBe(
      "It starts by itself after “Cart”.",
    );
  });
});

describe("the threads beside a queued one", () => {
  it("lists what it waits for and what waits for it, with how each stands", () => {
    const opened = queued("Address", ["Accounts", "Payment", "Old", "Gone"], {
      type: "threads",
      threadIds: [id("Accounts"), id("Payment")],
    });
    const { waitsFor, next } = queuedThreadView(opened, [
      opened,
      thread("Accounts", running),
      thread("Payment", running, asks),
      queued("Checkout", ["Address"]),
      queued("Emails", ["Checkout"]),
      queued("Dropped", ["Address"], { type: "removed" }),
    ])!;
    expect(waitsFor.map((link) => [link.title, queuedThreadLinkLabel(link)])).toEqual([
      ["Accounts", "Working"],
      ["Payment", "Your turn"],
      ["Old", "Done"],
      ["Gone", "Done"],
    ]);
    expect(next.map((link) => [link.title, queuedThreadLinkLabel(link)])).toEqual([
      ["Checkout", "Queued"],
    ]);
  });

  it("says nothing of a thread it has no copy of while others block", () => {
    const opened = queued("Address", ["Old", "Photos"], {
      type: "blocked",
      blockers: [{ threadId: id("Photos"), reason: "deleted" }],
    });
    const { waitsFor } = queuedThreadView(opened, [opened])!;
    expect(waitsFor.map((link) => queuedThreadLinkLabel(link))).toEqual([null, "Deleted"]);
  });

  it("shows nothing once the thread started", () => {
    expect(queuedThreadView(thread("Address", { ...running, queue: null }), [])).toBeNull();
  });
});

it("offers the threads that can still finish, the closest first", () => {
  const elsewhere = ProjectId.make("elsewhere");
  const opened = queued("Address", ["Accounts"]);
  const others = [
    thread("Elsewhere", { projectId: elsewhere }),
    thread("Neighbour"),
    thread("Settled", { settledOverride: "settled" }),
    thread("Main chat"),
    { ...thread("Other machine"), environmentId: EnvironmentId.make("vps") },
    thread("Accounts", { projectId: elsewhere, settledOverride: "settled" }),
  ];
  expect(
    awaitableThreads(opened, [opened, ...others], new Set([id("Main chat")])).map(
      ({ title }) => title,
    ),
  ).toEqual(["Accounts", "Neighbour", "Elsewhere"]);
});
