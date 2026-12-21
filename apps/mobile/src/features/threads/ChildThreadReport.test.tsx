import type { OverviewSubagentStopTarget } from "@yunoo/client-runtime/state/thread-subagents";
import { type EnvironmentThreadShell, presentThreadShell } from "@yunoo/client-runtime/state/shell";
import { EnvironmentId, type OrchestrationV2Notification, ThreadId } from "@yunoo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { makeRawThreadShell } from "../../test-fixtures";

const state = vi.hoisted(() => ({
  shell: null as EnvironmentThreadShell | null,
  open: vi.fn(),
  stopTargets: [] as Array<OverviewSubagentStopTarget | null | undefined>,
}));

vi.mock("react-native", () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../state/entities", () => ({ useThreadShell: () => state.shell }));
vi.mock("./useOpenLinkedThread", () => ({ useOpenLinkedThread: () => state.open }));
vi.mock("./SubagentStopButton", () => ({
  SubagentStopButton: (props: {
    label: string;
    stopTarget?: OverviewSubagentStopTarget | null;
  }) => {
    state.stopTargets.push(props.stopTarget);
    return <button type="button">{`Stop ${props.label}`}</button>;
  },
}));

import { ChildThreadReportRow, ChildThreadStop } from "./ChildThreadReport";

const environmentId = EnvironmentId.make("env");
const main = ThreadId.make("bot-main:hugo:1");
const child = ThreadId.make("thread:keyboard");

function launched(fields: Partial<EnvironmentThreadShell> = {}) {
  state.shell = {
    ...presentThreadShell(
      environmentId,
      makeRawThreadShell({ id: child, title: "Keyboard", spawnedBy: { threadId: main } }),
    ),
    ...fields,
  };
}

function mount(node: ReactNode) {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(node));
  return {
    container,
    buttons: () => [...container.querySelectorAll("button")].map((button) => button.textContent),
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

const row = (outcome: OrchestrationV2Notification["outcome"]) => (
  <ChildThreadReportRow
    environmentId={environmentId}
    parentThreadId={main}
    childThreadId={child}
    outcome={outcome}
    detail="Page Up and Page Down: 10 years or 1?"
    fallback={<p>fallback</p>}
  />
);

it.each([
  ["updated", { hasPendingUserInput: true }, "Keyboard is waiting for you", "Reply"],
  ["updated", {}, "Keyboard was waiting for you", "Open"],
  ["completed", {}, "Keyboard finished", "Open"],
  ["failed", {}, "Keyboard failed", "Open"],
] as const)("reports a %s thread (%o) as %s", (outcome, fields, label, action) => {
  launched(fields);
  state.open.mockReset();
  using screen = mount(row(outcome));
  expect(screen.container.textContent).toContain(label);
  expect(screen.container.textContent).toContain("Page Up and Page Down");
  expect(screen.buttons()).toEqual([action]);
  act(() => screen.container.querySelector("button")?.click());
  expect(state.open).toHaveBeenCalledWith({ environmentId: "env", threadId: String(child) });
});

it("leaves a notice about another thread's child to the work log", () => {
  launched();
  using screen = mount(
    <ChildThreadReportRow
      environmentId={environmentId}
      parentThreadId={ThreadId.make("thread:other")}
      childThreadId={child}
      outcome="completed"
      detail={undefined}
      fallback={<p>fallback</p>}
    />,
  );
  expect(screen.container.textContent).toBe("fallback");
});

it("offers Stop on the thread while it runs, and none once it ended", () => {
  const running = {
    status: "running",
    activeRunId: null,
    providerInstanceId: makeRawThreadShell().providerInstanceId,
    providerName: null,
    lastError: null,
    updatedAt: "2026-12-21T10:00:00.000Z",
  } as const;
  state.stopTargets.length = 0;
  launched({ runtime: running });
  {
    using screen = mount(<ChildThreadStop environmentId={environmentId} threadId={child} />);
    expect(screen.buttons()).toEqual(["Stop Keyboard"]);
    expect(state.stopTargets).toEqual([{ kind: "thread", input: { threadId: child } }]);
  }
  launched({ runtime: { ...running, status: "completed" } });
  using screen = mount(<ChildThreadStop environmentId={environmentId} threadId={child} />);
  expect(screen.buttons()).toEqual([]);
});
