import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentInboxItem } from "@yunoo/client-runtime/state/inbox";
import { EnvironmentId, InboxItem, ThreadId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const waiting = vi.hoisted(() => ({ entry: null as EnvironmentInboxItem | null }));
vi.mock("./inbox", () => ({
  useInboxItemForThread: (environmentId: string | null, threadId: string | null) =>
    waiting.entry !== null &&
    waiting.entry.environmentId === environmentId &&
    waiting.entry.item.threadId === threadId
      ? waiting.entry
      : null,
}));

import { appAtomRegistry } from "./atom-registry";
import { inboxDecision, sentDecisionsAtom } from "./inbox-decision";
import { useThreadInboxDecision } from "./thread-inbox-decision";

const environmentId = EnvironmentId.make("environment");
const decode = Schema.decodeSync(InboxItem);
const entry = (id: string, threadId: string): EnvironmentInboxItem => ({
  environmentId,
  item: decode({
    id,
    threadId,
    botId: null,
    projectId: "project",
    title: "Title",
    summary: "Summary",
    createdAt: "2026-12-19T10:48:00.000Z",
    readAt: null,
    doneAt: null,
    kind: "question",
    requestId: `request-${id}`,
    responseCapability: "live",
    questions: [
      {
        id: "q1",
        header: "Q1",
        question: "Which one?",
        options: [
          { label: "A (Recommended)", description: "First." },
          { label: "B", description: "Second." },
        ],
      },
    ],
    ask: { type: "answer", recommended: { q1: [0] } },
  }),
});

let container: HTMLDivElement;
let root: Root;
let latest: ReturnType<typeof useThreadInboxDecision>;

function Probe(props: { readonly threadId: string; readonly threadAsks?: boolean }) {
  latest = useThreadInboxDecision(environmentId, ThreadId.make(props.threadId), props.threadAsks);
  return null;
}
const show = (threadId: string, threadAsks = false) =>
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <Probe threadId={threadId} threadAsks={threadAsks} />
      </RegistryContext.Provider>,
    ),
  );
/** The item as the server's list reads it: waiting, or gone from the waiting list once answered. */
const serverHolds = (held: EnvironmentInboxItem | null) => {
  waiting.entry = held;
};
const block = () => latest.block?.item.id ?? null;
const line = () => latest.answered?.entry.item.id ?? null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  appAtomRegistry.set(sentDecisionsAtom, []);
  waiting.entry = null;
});
afterEach(() => {
  act(() => root.unmount());
});

describe("useThreadInboxDecision", () => {
  it("shows the decision a thread waits on and the request it stands for", () => {
    const a = entry("a1", "thread-a");
    serverHolds(a);
    show("thread-a");
    expect(block()).toBe("a1");
    expect(latest.covered).toEqual(["request-a1"]);
  });

  it("leaves a question to the thread that shows it itself", () => {
    serverHolds(entry("a1", "thread-a"));
    show("thread-a", true);
    expect(block()).toBeNull();
    expect(latest.covered).toEqual([]);
  });

  it("holds the block while the answer is on its way, then shows the line", () => {
    const a = entry("a1", "thread-a");
    serverHolds(a);
    show("thread-a");
    const decision = inboxDecision(environmentId, a.item);

    act(() => {
      decision.begin("answered", { text: "B" });
    });
    serverHolds(null);
    show("thread-a");
    expect(block()).toBe("a1");
    expect(line()).toBeNull();

    act(() => latest.onSent({ outcome: "answered", text: "B" }));
    act(() => decision.settle());
    expect(block()).toBeNull();
    expect(line()).toBe("a1");
    expect(latest.answered?.text).toBe("B");
    expect(latest.covered).toEqual(["request-a1"]);
  });

  it("keeps the line once the server has published the decision", () => {
    const a = entry("a1", "thread-a");
    serverHolds(a);
    show("thread-a");
    const decision = inboxDecision(environmentId, a.item);
    act(() => {
      decision.begin("answered");
    });
    serverHolds(null);
    show("thread-a");
    act(() => latest.onSent({ outcome: "answered", text: undefined }));
    act(() => {
      decision.settle();
      appAtomRegistry.set(sentDecisionsAtom, []);
    });
    expect(block()).toBeNull();
    expect(line()).toBe("a1");
  });

  it("puts the block back when the send fails", () => {
    const a = entry("a1", "thread-a");
    serverHolds(a);
    show("thread-a");
    const decision = inboxDecision(environmentId, a.item);
    act(() => {
      decision.begin("answered", { text: "B" });
    });
    serverHolds(null);
    show("thread-a");
    expect(block()).toBe("a1");

    act(() => decision.rollback("The answer was not sent"));
    serverHolds(a);
    show("thread-a");
    expect(block()).toBe("a1");
    expect(line()).toBeNull();
  });

  it("drops the block when another device answers", () => {
    const a = entry("a1", "thread-a");
    serverHolds(a);
    show("thread-a");
    expect(block()).toBe("a1");

    serverHolds(null);
    show("thread-a");
    expect(block()).toBeNull();
    expect(line()).toBeNull();
    expect(latest.covered).toEqual([]);
  });

  it("shows nothing of one thread in the next one the route opens", () => {
    const a = entry("a1", "thread-a");
    serverHolds(a);
    show("thread-a");
    const decision = inboxDecision(environmentId, a.item);
    act(() => {
      decision.begin("answered");
    });
    serverHolds(null);
    show("thread-a");
    expect(block()).toBe("a1");

    show("thread-b");
    expect(block()).toBeNull();
    expect(line()).toBeNull();
    expect(latest.covered).toEqual([]);

    show("thread-a");
    act(() => latest.onSent({ outcome: "answered", text: undefined }));
    act(() => decision.settle());
    expect(line()).toBe("a1");
    show("thread-b");
    expect(block()).toBeNull();
    expect(line()).toBeNull();
  });

  it("shows the decision of the new thread after the old one", () => {
    const a = entry("a1", "thread-a");
    const b = entry("b1", "thread-b");
    serverHolds(a);
    show("thread-a");
    expect(block()).toBe("a1");

    serverHolds(b);
    show("thread-b");
    expect(block()).toBe("b1");
  });
});
