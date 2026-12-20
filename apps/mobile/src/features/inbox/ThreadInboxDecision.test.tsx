import type { EnvironmentInboxItem } from "@yunoo/client-runtime/state/inbox";
import { EnvironmentId, InboxItem } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../state/inbox", () => ({ useInboxBotName: () => () => null }));
vi.mock("./InboxDecision", () => ({ InboxDecision: () => <div>block</div> }));

import type { AnsweredInboxDecision } from "../../state/thread-inbox-decision";
import { ThreadInboxDecision } from "./ThreadInboxDecision";

const decode = Schema.decodeSync(InboxItem);
const entry = (recommended: boolean): EnvironmentInboxItem => ({
  environmentId: EnvironmentId.make("environment"),
  item: decode({
    id: "item",
    threadId: "thread",
    botId: null,
    projectId: "project",
    title: "Title",
    summary: "Summary",
    createdAt: "2026-12-19T10:48:00.000Z",
    readAt: null,
    doneAt: null,
    kind: "question",
    requestId: "request",
    responseCapability: "live",
    questions: [
      {
        id: "q1",
        header: "Q1",
        question: "Which one?",
        options: [
          { label: recommended ? "A (Recommended)" : "A", description: "First." },
          { label: "B", description: "Second." },
        ],
      },
    ],
    ask: { type: "answer", ...(recommended ? { recommended: { q1: [0] } } : {}) },
  }),
});

let container: HTMLDivElement;
let root: Root;
const render = (decision: {
  block: EnvironmentInboxItem | null;
  answered: AnsweredInboxDecision | null;
}) =>
  act(() =>
    root.render(<ThreadInboxDecision decision={{ ...decision, onSent: vi.fn(), covered: [] }} />),
  );

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
});

describe("ThreadInboxDecision", () => {
  it("renders nothing without a block or a line", () => {
    render({ block: null, answered: null });
    expect(container.textContent).toBe("");
  });

  it("renders the block of a decision that waits", () => {
    render({ block: entry(true), answered: null });
    expect(container.textContent).toBe("block");
  });

  it("says which button was pressed", () => {
    render({ block: null, answered: { entry: entry(true), outcome: "answered", text: undefined } });
    expect(container.textContent).toBe("You answered: A");
  });

  it("says the text that was sent", () => {
    render({ block: null, answered: { entry: entry(true), outcome: "answered", text: "Maybe B" } });
    expect(container.textContent).toBe("You answered: Maybe B");
  });

  it("says Stop or Deny for those answers", () => {
    render({ block: null, answered: { entry: entry(true), outcome: "stopped", text: undefined } });
    expect(container.textContent).toBe("You answered: Stop");
    render({ block: null, answered: { entry: entry(true), outcome: "denied", text: undefined } });
    expect(container.textContent).toBe("You answered: Deny");
  });

  it("falls back to a plain line when the answer has no label", () => {
    render({
      block: null,
      answered: { entry: entry(false), outcome: "answered", text: undefined },
    });
    expect(container.textContent).toBe("You answered.");
  });
});
