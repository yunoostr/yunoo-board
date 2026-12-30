import { RegistryContext } from "@effect/atom-react";
import {
  EnvironmentId,
  WorkflowRequestError,
  type WorkflowRun,
  type WorkflowRunsSnapshot,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type Reply = AsyncResult.AsyncResult<void, Error>;
const { server, stubs } = vi.hoisted(() => ({
  stubs: () => import("../automations/testing/nativeStubs"),
  server: {
    does: null as (() => Reply | Promise<Reply>) | null,
    sent: [] as Array<object>,
    navigate: vi.fn(),
    alert: vi.fn(),
  },
}));

vi.mock("react-native", stubs);
vi.mock("react-native-safe-area-context", stubs);
vi.mock("../../components/ui/AppActivityIndicator", stubs);
vi.mock("../../components/ui/AppBar", stubs);
vi.mock("../../components/ui/AppSymbol", stubs);
vi.mock("../../components/ui/AppText", stubs);
vi.mock("../../components/ui/Button", stubs);
vi.mock("../../components/ui/ScreenScrollView", stubs);
vi.mock("../../components/ui/Dialog", () => ({ alert: server.alert }));
vi.mock("../../components/RelativeTime", () => ({ RelativeTime: () => null }));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: (props: { readonly options: ReadonlyArray<{ readonly label: string }> }) =>
    props.options.map(({ label }) => <p key={label}>{label}</p>),
}));
vi.mock("../../native/StackHeader", () => ({ NativeStackScreenOptions: () => null }));
vi.mock("../../native/SelectableMarkdownText", () => ({ SelectableMarkdownText: () => null }));
vi.mock("../../native/useOpenPullRequest", () => ({ useOpenPullRequest: () => vi.fn() }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: vi.fn() }));
vi.mock("../automations/CodeWorkflowRows", () => ({ CodeIcon: () => null }));
vi.mock("../workflows/WorkflowStepCard", async () => ({
  Card: (await stubs()).Card,
  plain: (text: string) => text,
  reportFailure: (title: string) => server.alert(title),
}));
vi.mock("../files/FileMarkdownPreview", () => ({ useMarkdownPreviewStyles: () => ({}) }));
vi.mock("../connection/useRetryEnvironment", () => ({ useRetryEnvironment: () => vi.fn() }));
vi.mock("../threads/thread-inspector-navigation", () => ({ useOpenThread: () => vi.fn() }));
vi.mock("../layout/workspace/useSelectWorkspaceTab", () => ({ useSelectWorkspaceTab: vi.fn }));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => server.navigate,
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabControls: () => null,
}));
vi.mock("../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("../push/PushPermissionRow", () => ({ PushPermissionRow: () => null }));
vi.mock("./AutomationRequest", () => ({ AutomationRequest: () => null }));
vi.mock("./AutomationRequestRow", () => ({ AutomationRequestRow: () => null }));
vi.mock("./InboxDecision", () => ({ InboxDecision: () => null }));
vi.mock("./InboxBotExchange", () => ({ InboxBotExchange: () => null }));
vi.mock("../../components/BotFace", stubs);
vi.mock("@react-navigation/native", () => ({
  StackActions: {},
  useNavigation: () => ({ navigate: server.navigate, goBack: vi.fn() }),
  useNavigationState: () => null,
}));
vi.mock("../../state/bot-directory", () => ({ useBot: () => null }));
vi.mock("../../state/spaces", () => ({
  useSpaceView: () => ({ servers: new Map(), spaces: [], open: null }),
}));
vi.mock("../../state/automation-inbox", () => ({
  useAutomationInbox: () => ({ waiting: [], done: [], loaded: true }),
  useAutomationItem: () => null,
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    workflowsLive: () => liveAtom,
    answerWorkflowQuestion: { permissionAtom: () => mayAnswerAtom },
  },
}));
vi.mock("../../state/presentation", async () => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    environmentIdsAtom: Atom.make([EnvironmentId.make("mac")]),
    environmentPresentations: { presentationAtom: () => presentationAtom },
    useEnvironmentPresentation: () => ({ presentation: useAtomValue(presentationAtom) }),
  };
});
vi.mock("../../state/inbox", async () => {
  const { useAtomValue } = await import("@effect/atom-react");
  const useIsAway = () => useAtomValue(presentationAtom).connection.phase !== "connected";
  return {
    inboxEnvironment: { markRead: {} },
    useInbox: () => ({
      pending: [],
      done: [],
      othersCount: 0,
      loaded: true,
      offlineEnvironmentIds: useIsAway() ? ["mac"] : [],
      unansweredEnvironmentIds: [],
    }),
    useInboxItem: () => null,
    useInboxBotName: () => () => null,
    useInboxEnvironmentOffline: useIsAway,
  };
});
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    () =>
    async ({ input }: { readonly input: object }) => {
      server.sent.push(input);
      return server.does?.() ?? AsyncResult.success(undefined);
    },
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { codeWorkflowCountAtom, workflowQuestionCountAtom } from "../../state/code-workflows";
import { InboxItemScreen } from "./InboxItemScreen";
import { InboxScreen } from "./InboxScreen";

const machine = (isAllowed = true, phase = "connected") => ({
  entry: { enabled: true, target: { label: "macbook" } },
  connection: { phase },
  serverConfig: {
    settings: { workflowsEnabled: isAllowed },
    environment: { capabilities: { workflowFilesConsent: true, workflowHistory: true } },
  },
});
const presentationAtom = Atom.make(machine()).pipe(Atom.keepAlive);
const mayAnswerAtom = Atom.make(true).pipe(Atom.keepAlive);
const liveAtom = Atom.make<AsyncResult.AsyncResult<WorkflowRunsSnapshot, Error>>(
  AsyncResult.initial(true),
).pipe(Atom.keepAlive);

const ID = `workflow:${JSON.stringify(["r1", "ok"])}`;
const asking = (over: Partial<WorkflowRunsSnapshot> = {}): WorkflowRunsSnapshot => ({
  workflows: [],
  runs: [{ runId: "r1", workflow: "publication" } as WorkflowRun],
  questions: [
    {
      runId: "r1",
      name: "ok",
      request: {
        title: "Publish 0.6?",
        choices: ["Publish", "Wait"],
        choiceDetails: [{ value: "Wait", requireReason: true }],
      },
      askedAt: "2026-12-28T09:00:00.000Z",
      thread: null,
    },
  ],
  definition: { revision: 1, problem: null },
  ...over,
});
const lists = (snapshot: WorkflowRunsSnapshot) =>
  act(async () => appAtomRegistry.set(liveAtom, AsyncResult.success(snapshot)));
const over = asking({ questions: [] });
const is = (isAllowed: boolean, phase?: string) =>
  act(async () => appAtomRegistry.set(presentationAtom, machine(isAllowed, phase)));

const mount = (screen: ReactNode) => {
  const page = document.createElement("div");
  const root = createRoot(page);
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>{screen}</RegistryContext.Provider>,
    ),
  );
  const button = (label: string) =>
    [...page.querySelectorAll("button")].find((each) => each.textContent === label);
  return {
    page,
    button,
    text: () => page.textContent ?? "",
    tap: (label: string, times = 1) =>
      act(async () => {
        const element = button(label);
        for (let each = 0; each < times; each += 1) element?.click();
      }),
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
};
const open = () =>
  mount(<InboxItemScreen route={{ params: { environmentId: "mac", itemId: ID } }} />);

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  server.does = null;
  server.sent.length = 0;
  server.navigate.mockClear();
  server.alert.mockClear();
  appAtomRegistry.set(mayAnswerAtom, true);
  await is(true);
  await lists(asking());
});

it("lists the question among what waits, counts it, and opens it", async () => {
  using screen = mount(<InboxScreen />);
  expect(screen.text()).toContain("For you 1");
  expect(screen.text()).toContain("Publish 0.6?");
  expect(appAtomRegistry.get(workflowQuestionCountAtom)).toEqual({ count: 1, loaded: true });
  await act(async () => screen.page.querySelector("button")?.click());
  expect(server.navigate).toHaveBeenCalledWith({
    name: "InboxItem",
    params: { environmentId: "mac", itemId: ID },
  });
  await lists(over);
  expect(screen.text()).toContain("Nothing is waiting for you.");
});

it("does not say that nothing waits before the list is there, nor that it is whole when cut", async () => {
  // What a server sends between two engines says nothing of what is asked.
  await lists({ workflows: [], runs: [], questions: [] });
  using screen = mount(<InboxScreen />);
  expect(appAtomRegistry.get(workflowQuestionCountAtom).loaded).toBe(false);
  expect(screen.text()).not.toContain("Nothing is waiting");
  // Away, it is not waited for.
  await is(true, "offline");
  expect(appAtomRegistry.get(workflowQuestionCountAtom).loaded).toBe(true);
  await is(true);
  await lists(asking({ unlisted: { runs: 0, questions: 2 } }));
  expect(screen.text()).toContain("Too many runs wait on macbook to list them all");
});

it("sends one answer for two taps, and says what was answered once the question is gone", async () => {
  let reply = (_: Reply) => {};
  server.does = () => new Promise<Reply>((resolve) => (reply = resolve));
  using screen = open();
  await screen.tap("Publish", 2);
  expect(server.sent).toEqual([{ runId: "r1", name: "ok", choice: "Publish" }]);
  // The list can come before the reply.
  await lists(over);
  await act(async () => reply(AsyncResult.success(undefined)));
  expect(screen.text()).toContain("You answered “Publish”. The workflow goes on.");
  expect(screen.button("Wait")).toBeUndefined();
  await screen.tap("See the run");
  expect(server.navigate).toHaveBeenCalledWith("WorkflowRun", {
    environmentId: "mac",
    runId: "r1",
  });
});

it("does not say that a paused run goes on for its answer alone", async () => {
  const runs = [{ runId: "r1", workflow: "publication", status: "paused" } as WorkflowRun];
  await lists(asking({ runs }));
  using screen = open();
  expect(screen.text()).toContain("the run goes on once it is resumed too");
  await screen.tap("Publish");
  await lists(asking({ runs, questions: [] }));
  expect(screen.text()).toContain("You answered “Publish”. The run is paused: open it and resume");
  expect(screen.text()).not.toContain("The workflow goes on.");
});

it("asks for a reason first, and keeps what was typed when another answer came before", async () => {
  using screen = open();
  await screen.tap("Wait");
  expect(server.sent).toEqual([]);
  expect(screen.text()).toContain("needs a reason");
  const field = screen.page.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      field,
      "Too soon",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  server.does = () =>
    AsyncResult.failure(
      Cause.fail(new WorkflowRequestError({ message: "Taken", isAnswered: true })),
    );
  await screen.tap("Wait");
  expect(server.sent).toEqual([{ runId: "r1", name: "ok", choice: "Wait", reason: "Too soon" }]);
  expect(server.alert).toHaveBeenCalledWith(
    "Could not send the answer",
    "Another answer to “Publish 0.6?” was already taken, so yours was not.",
  );
  await lists(over);
  expect(screen.text()).toContain("This question no longer waits for you.");
  expect(screen.text()).toContain("Too soon");
});

it.each([
  { how: "the connection dropped", cause: Cause.interrupt() },
  { how: "the reply was lost", cause: Cause.fail(new Error("SocketCloseError")) },
])("does not say that the answer was not taken when $how", async ({ cause }) => {
  using screen = open();
  server.does = () => AsyncResult.failure(cause);
  await screen.tap("Publish");
  expect(server.alert).toHaveBeenCalledExactlyOnceWith(
    "No answer came",
    "The connection dropped before this finished. Look at where the run is before you try again.",
  );
  expect(screen.button("Publish")?.disabled).toBe(false);
});

it("keeps a question open whose run cannot take the answer now, and says why", async () => {
  using screen = open();
  server.does = () =>
    AsyncResult.failure(Cause.fail(new WorkflowRequestError({ message: "No.", isStuck: true })));
  await screen.tap("Publish");
  expect(server.alert).toHaveBeenLastCalledWith(
    "Could not send the answer",
    expect.stringMatching(/this run cannot go on.*The question stays open/),
  );
  expect(screen.button("Publish")?.disabled).toBe(false);
});

it("counts the workflows of the connected machines once they are told", async () => {
  using _screen = open();
  const count = () => appAtomRegistry.get(codeWorkflowCountAtom);
  await lists(asking({ workflows: [{ name: "review", version: 1, triggers: [] }] }));
  // The one that asks counts too, though no file defines it any more: the list shows both.
  expect(count()).toBe(2);
  await is(true, "offline");
  expect(count()).toBe(0);
  await is(false);
  expect(count()).toBe(0);
  await is(true);
  await act(async () => appAtomRegistry.set(liveAtom, AsyncResult.initial(true)));
  expect(count()).toBeNull();
});

it("holds the answers while nothing tells whether the question still waits", async () => {
  using screen = open();
  await is(false);
  expect(screen.text()).toContain("The workflow files are stopped on macbook.");
  expect(screen.text()).not.toContain("no longer waits");
  expect(screen.button("Publish")?.disabled).toBe(true);
  await is(true, "offline");
  expect(screen.text()).toContain("macbook is offline.");
  expect(screen.button("Publish")?.disabled).toBe(true);
  expect(screen.text()).not.toContain("not answer them");
  await is(true);
  expect(screen.button("Publish")?.disabled).toBe(false);
});

it("says so to a connection that may only read, and starts afresh when it is asked again", async () => {
  using screen = open();
  await screen.tap("Publish");
  expect(screen.text()).toContain("You answered “Publish”.");
  const [question] = asking().questions;
  await lists(asking({ questions: [{ ...question!, askedAt: "2026-12-28T10:00:00.000Z" }] }));
  expect(screen.button("Publish")?.disabled).toBe(false);
  await act(async () => appAtomRegistry.set(mayAnswerAtom, false));
  expect(screen.button("Publish")?.disabled).toBe(true);
  expect(screen.text()).toContain("This connection can read runs but not answer them.");
});
