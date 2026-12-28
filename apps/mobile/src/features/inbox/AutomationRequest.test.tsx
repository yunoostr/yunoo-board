import { RegistryContext } from "@effect/atom-react";
import {
  AutomationAnswerClosedError,
  AutomationId,
  type AutomationInboxItem,
  type AutomationInboxList,
  AutomationRunError,
  EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Reply = AsyncResult.AsyncResult<void, Error>;
const { server, stubs } = vi.hoisted(() => ({
  stubs: () => import("../automations/testing/nativeStubs"),
  server: {
    isAway: false,
    /** What the server does with what it is sent. */
    does: {} as Record<string, () => Reply | Promise<Reply>>,
    sent: [] as Array<{ readonly what: string; readonly input: object }>,
    navigate: vi.fn(),
  },
}));

vi.mock("react-native", stubs);
vi.mock("uniwind", stubs);
vi.mock("react-native-safe-area-context", stubs);
vi.mock("../../components/BotFace", stubs);
vi.mock("../../components/ui/AppActivityIndicator", stubs);
vi.mock("../../components/ui/AppBar", stubs);
vi.mock("../../components/ui/AppSymbol", stubs);
vi.mock("../../components/ui/AppText", stubs);
vi.mock("../../components/ui/Button", stubs);
vi.mock("../../components/ui/ScreenScrollView", stubs);
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: (props: {
    readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
    readonly onSelect: (value: string) => void;
  }) =>
    props.options.map(({ label, value }) => (
      <button key={value} onClick={() => props.onSelect(value)}>{`Tab ${label}`}</button>
    )),
}));
vi.mock("../../native/StackHeader", () => ({ NativeStackScreenOptions: () => null }));
vi.mock("../../native/SelectableMarkdownText", () => ({ SelectableMarkdownText: () => null }));
vi.mock("../../native/useOpenPullRequest", () => ({ useOpenPullRequest: () => vi.fn() }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenWebLink: vi.fn() }));
vi.mock("../automations/AutomationIcon", () => ({
  AutomationIcon: () => null,
  serviceName: (kind: string) => (kind === "linear" ? "Linear" : kind),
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
vi.mock("./InboxDecision", () => ({ InboxDecision: () => null }));
vi.mock("./InboxBotExchange", () => ({ InboxBotExchange: () => null }));
vi.mock("@react-navigation/native", () => ({
  StackActions: {},
  useNavigation: () => ({ navigate: server.navigate, goBack: vi.fn() }),
  useNavigationState: () => null,
}));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("@yunoo/client-runtime/state/automationInbox", async (original) => ({
  ...(await original<object>()),
  createAutomationInboxEnvironmentAtoms: () => ({
    list: () => listAtom,
    answer: { name: "answer", permissionAtom: () => mayAnswerAtom },
    done: { name: "done", permissionAtom: () => mayAnswerAtom },
  }),
}));
vi.mock("../../state/presentation", async () => {
  const { Atom: Atoms } = await import("effect/reactivity");
  const presentation = () => ({
    entry: { enabled: true, target: { label: "macbook" } },
    connection: { phase: "connected" },
    serverConfig: { settings: { automationsEnabled: true } },
  });
  return {
    environmentIdsAtom: Atoms.make(["mac"]),
    environmentPresentations: { presentationAtom: () => presentationAtom },
    useEnvironmentPresentation: () => ({ presentation: presentation() }),
  };
});
vi.mock("../../state/bot-directory", async () => {
  const { Atom: Atoms } = await import("effect/reactivity");
  return {
    botEnvironmentsAtom: Atoms.make([
      { environmentId: "mac", bots: [{ id: "juno", name: "Juno" }] },
    ]),
    useBot: () => null,
  };
});
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ environmentId: "mac", id: "shop", title: "Shop" }],
}));
vi.mock("../../state/code-workflows", () => ({
  useWorkflowQuestions: () => ({ entries: [], loading: [], unread: [], stopped: [], cut: [] }),
  findWorkflowQuestion: () => null,
}));
vi.mock("./WorkflowQuestion", () => ({}));
vi.mock("../../state/inbox", () => ({
  inboxEnvironment: { markRead: { name: "markRead" } },
  useInbox: () => ({
    pending: [],
    done: [],
    othersCount: 0,
    loaded: true,
    offlineEnvironmentIds: server.isAway ? ["mac"] : [],
    unansweredEnvironmentIds: [],
  }),
  useInboxItem: () => null,
  useInboxBotName: () => () => null,
  useInboxEnvironmentOffline: () => server.isAway,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    ({ name }: { readonly name: string }) =>
    async ({ input }: { readonly input: object }) => {
      server.sent.push({ what: name, input });
      return server.does[name]?.() ?? AsyncResult.success(undefined);
    },
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { givenAnswersAtom } from "../../state/automation-answer";
import { automationInboxCountAtom } from "../../state/automation-inbox";
import { InboxItemScreen } from "./InboxItemScreen";
import { InboxScreen } from "./InboxScreen";

const listAtom = Atom.make<AsyncResult.AsyncResult<AutomationInboxList, Error>>(
  AsyncResult.initial(true),
).pipe(Atom.keepAlive);
const mayAnswerAtom = Atom.make(true).pipe(Atom.keepAlive);
const presentationAtom = Atom.make({
  entry: { enabled: true, target: { label: "macbook" } },
  connection: { phase: "connected" },
  serverConfig: { settings: { automationsEnabled: true } },
}).pipe(Atom.keepAlive);

const at = (hour: number, minute = 0) => new Date(2026, 11, 26, hour, minute).toISOString();
type Of<Kind> = Extract<AutomationInboxItem, { readonly kind: Kind }>;
const base = {
  automationId: AutomationId.make("a-1"),
  automationName: "Review new PRs",
  runId: "run-1",
  createdAt: at(9, 38),
  doneAt: null,
};
/** An approval as `automations.inboxSubscribe` lists it. */
const approval = (over: Partial<Of<"approval">> = {}): Of<"approval"> => ({
  ...base,
  id: "run-1:ask",
  step: "ask",
  kind: "approval",
  question: "Post this review on acme/shop#42?\n\nThe migration cannot be undone.",
  asked: {
    title: "Post this review on acme/shop#42?",
    body: [{ text: "The migration cannot be undone.", from: "bot" }],
  },
  approveLabel: "Post",
  refuseLabel: "Do not post",
  deadline: null,
  outcome: null,
  about: { name: "acme/shop#42", url: "https://github.com/acme/shop/pull/42" },
  bot: { id: "juno" },
  ifApproved: {
    targets: [
      {
        kind: "pullRequest",
        service: "github",
        name: "acme/shop#42",
        title: "Keep the basket",
        url: "https://github.com/acme/shop/pull/42",
        changes: [{ action: "comment", step: "say" }],
      },
    ],
  },
  ifRefused: { targets: [] },
  ...over,
});
const failed: Of<"runFailed"> = {
  ...base,
  id: "run-2:failed",
  automationName: "Sort issues",
  runId: "run-2",
  step: "move",
  createdAt: at(8, 12),
  kind: "runFailed",
  stepTitle: "Move it",
  tries: 3,
  failure: { code: "unavailable", service: "linear" },
  about: { name: "VEL-50", title: "Empty export", url: "https://linear.app/v/issue/VEL-50" },
};

const refused = (error: Error) => AsyncResult.failure<never, Error>(Cause.fail(error));
/** The server sends its list again. */
const lists = (...items: ReadonlyArray<AutomationInboxItem>) =>
  act(async () => appAtomRegistry.set(listAtom, AsyncResult.success({ items })));

const mount = (screen: () => ReactNode) => {
  const page = document.createElement("div");
  const root = createRoot(page);
  const render = () =>
    act(() =>
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>{screen()}</RegistryContext.Provider>,
      ),
    );
  render();
  const button = (label: string) =>
    [...page.querySelectorAll("button")].find((each) => each.textContent === label);
  return {
    page,
    render,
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
const open = (itemId = "run-1:ask") =>
  mount(() => <InboxItemScreen route={{ params: { environmentId: "mac", itemId } }} />);
/** The page of a first item, which then shows another one in place, as beside a list. */
const openFirst = (first: string) => {
  let itemId = first;
  const screen = mount(() => (
    <InboxItemScreen route={{ params: { environmentId: "mac", itemId } }} />
  ));
  const show = (next: string) => {
    itemId = next;
    screen.render();
  };
  return Object.assign(screen, { show });
};
const inbox = () => mount(() => <InboxScreen />);
const badge = () => appAtomRegistry.get(automationInboxCountAtom).count;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 26, 9, 41) });
  server.isAway = false;
  server.does = {};
  server.sent.length = 0;
  server.navigate.mockClear();
  appAtomRegistry.set(givenAnswersAtom, new Map());
  appAtomRegistry.set(mayAnswerAtom, true);
  await lists(approval());
});
afterEach(() => vi.useRealTimers());

describe("an approval", () => {
  it("shows the question, who wrote the rest, and what each answer leads to", () => {
    using screen = open();
    expect(screen.page.querySelector("[role=header]")?.textContent).toBe(
      "Post this review on acme/shop#42?",
    );
    expect(screen.text()).toContain("Written by a botThe migration cannot be undone.");
    expect(screen.text()).toContain(
      "If you choose “Post”acme/shop#42 · Keep the basketgets a comment",
    );
    expect(screen.text()).toContain(
      "If you choose “Do not post”Nothing changes: the automation ends there.",
    );
  });

  it("lets no value turn round the owner's words after it", async () => {
    await lists(
      approval({
        asked: {
          title: "Close it?",
          body: [
            { text: "Close " },
            { text: "a\u2069\u202Eb\u2066c", from: "issue" },
            { text: " and tell its author." },
          ],
        },
      }),
    );
    using screen = open();
    expect(screen.text()).toContain("Close \u2068abc\u2069 and tell its author.");
  });

  it("sends one answer for two taps, and none for the other choice meanwhile", async () => {
    let reply: (answer: Reply) => void = () => undefined;
    server.does["answer"] = () => new Promise<Reply>((resolve) => (reply = resolve));
    using screen = open();
    await screen.tap("Post", 2);
    await screen.tap("Do not post");
    expect(server.sent).toEqual([{ what: "answer", input: { id: "run-1:ask", approve: true } }]);
    expect(screen.text()).not.toContain("The automation went on");
    await act(async () => reply(AsyncResult.success(undefined)));
    expect(screen.text()).toContain("You chose “Post”. The automation went on.");
    expect(screen.button("Post")).toBeUndefined();
    expect(screen.button("Do not post")).toBeUndefined();
  });

  it("takes no second answer from the page opened again before the first came back", async () => {
    let reply: (answer: Reply) => void = () => undefined;
    server.does["answer"] = () => new Promise<Reply>((resolve) => (reply = resolve));
    {
      using screen = open();
      await screen.tap("Post");
    }
    using again = open();
    await again.tap("Do not post");
    expect(server.sent).toHaveLength(1);
    await act(async () => reply(AsyncResult.success(undefined)));
    expect(again.text()).toContain("You chose “Post”. The automation went on.");
  });

  it("does not say it was taken when no answer came back, and lets the owner choose again", async () => {
    server.does["answer"] = () => refused(new Error("The connection dropped"));
    using screen = open();
    await screen.tap("Post");
    expect(screen.text()).toContain("No answer came back");
    expect(screen.text()).not.toContain("The automation went on");
    expect(badge()).toBe(1);
    // It had been received: the server turns the second one down, and its list says which it kept.
    server.does["answer"] = () => refused(new AutomationAnswerClosedError({ id: "run-1:ask" }));
    await screen.tap("Do not post");
    expect(screen.text()).toContain("This request no longer waits for you.");
    expect(screen.text()).not.toContain("You chose “Do not post”");
    expect(screen.button("Post")).toBeUndefined();
    await lists(approval({ outcome: "approved", doneAt: at(9, 41) }));
    expect(screen.text()).toContain("You chose “Post”. The automation went on.");
  });

  it("follows an answer given on the computer, before or during a tap here", async () => {
    using screen = open();
    server.does["answer"] = () => refused(new AutomationAnswerClosedError({ id: "run-1:ask" }));
    await screen.tap("Post");
    expect(screen.text()).toContain("This request no longer waits for you.");
    await lists(approval({ outcome: "refused", doneAt: at(9, 40) }));
    expect(screen.text()).toContain("You chose “Do not post”. The automation took the other path.");
    expect(screen.button("Post")).toBeUndefined();
  });

  it("says that a run nobody can make go on took no answer, and opens it to be stopped", async () => {
    server.does["answer"] = () =>
      refused(new AutomationRunError({ problem: "Not taken.", code: "cannotGoOn" }));
    using screen = open();
    expect(screen.button("See the run")).toBeUndefined();
    await screen.tap("Post");
    expect(screen.text()).toContain("Your answer was not taken: this run cannot go on");
    expect(screen.text()).toContain("open the run to stop it");
    await screen.tap("See the run");
    expect(server.navigate).toHaveBeenCalledWith("AutomationRun", {
      environmentId: "mac",
      automationId: approval().automationId,
      runId: "run-1",
    });
  });

  it("asks to answer again in a moment when the run is only not loaded yet", async () => {
    server.does["answer"] = () =>
      refused(new AutomationRunError({ problem: "Not taken.", code: "notLoadedYet" }));
    using screen = open();
    await screen.tap("Post");
    expect(screen.text()).toContain("is not loaded yet. Answer again in a moment.");
    expect(screen.button("See the run")).toBeUndefined();
    expect(screen.button("Post")?.disabled).toBe(false);
  });

  it("says why the server did not take it, and keeps the choice", async () => {
    server.does["answer"] = () =>
      refused(new AutomationRunError({ problem: "The answer was not taken: answer in a moment." }));
    using screen = open();
    await screen.tap("Post");
    expect(screen.text()).toContain("The answer was not taken: answer in a moment.");
    expect(screen.button("Post")?.disabled).toBe(false);
    server.does = {};
    await screen.tap("Post");
    expect(screen.text()).toContain("You chose “Post”. The automation went on.");
  });

  it("recalls a first answer that was lost when the server turns the next one down", async () => {
    server.does["answer"] = () => refused(new Error("The connection dropped"));
    using screen = open();
    await screen.tap("Post");
    server.does["answer"] = () => refused(new AutomationRunError({ problem: "Try in a moment." }));
    await screen.tap("Do not post");
    expect(screen.text()).toContain("Try in a moment.");
    expect(screen.text()).toContain("what you chose may have been received");
    expect(screen.button("Do not post")?.disabled).toBe(false);
  });

  it("leaves the list and the badge once taken, before the server lists it so", async () => {
    using list = inbox();
    expect(list.button("Tab For you 1")).toBeDefined();
    expect(badge()).toBe(1);
    using screen = open();
    await screen.tap("Post");
    expect(badge()).toBe(0);
    expect(list.button("Tab For you")).toBeDefined();
    await list.tap("Tab Done");
    expect(list.text()).toContain("You chose “Post”. The automation went on.");
  });

  it("is asked for anew when the server makes it again under the same id", async () => {
    using screen = open();
    await screen.tap("Post");
    await lists(approval({ createdAt: at(9, 50) }));
    expect(screen.button("Post")?.disabled).toBe(false);
    expect(badge()).toBe(1);
  });

  it("sends nothing to a machine that is away, nor without the right to answer", async () => {
    server.isAway = true;
    using screen = open();
    expect(screen.button("Post")?.disabled).toBe(true);
    expect(screen.text()).toContain("macbook is offline.");
    server.isAway = false;
    await act(async () => appAtomRegistry.set(mayAnswerAtom, false));
    screen.render();
    expect(screen.button("Post")?.disabled).toBe(true);
    expect(screen.text()).toContain("You are not allowed to answer on macbook.");
  });

  it("stays on screen without its choices when the server forgets it", async () => {
    using screen = open();
    await lists();
    expect(screen.text()).toContain("This request no longer waits for you.");
    expect(screen.button("Post")).toBeUndefined();
  });

  it("holds nothing unknown for sure when an older server told only a part", async () => {
    const { ifApproved: _, ifRefused: __, asked: ___, ...older } = approval();
    await lists(older);
    using screen = open();
    expect(screen.page.querySelector("[role=header]")?.textContent).toBe(
      "Post this review on acme/shop#42?",
    );
    expect(screen.text()).not.toContain("Nothing changes");
    expect(
      screen.text().split("Other things may change, and Yunoo cannot tell which."),
    ).toHaveLength(3);
  });
});

describe("a message", () => {
  it("leads from a run that stopped to its page", async () => {
    await lists(failed);
    using screen = open("run-2:failed");
    expect(screen.text()).toContain("A run stopped: the step “Move it” failed.");
    await screen.tap("See the run");
    expect(server.navigate).toHaveBeenCalledWith("AutomationRun", {
      environmentId: "mac",
      automationId: "a-1",
      runId: "run-2",
    });
  });

  it("counts the runs it stands for, and leads to the latest", async () => {
    const { about: _about, ...alone } = failed;
    await lists({ ...alone, passes: 12 });
    using screen = open("run-2:failed");
    expect(screen.text()).toContain("12 runs stopped: the step “Move it” failed.");
    expect(screen.text()).toContain("each one waits for you. This is about the latest.");
    // The latest went on: the message is about another one, which is alone now.
    const doneAt = "2026-12-23T10:00:00.000Z";
    await lists({ ...alone, passes: 2, doneAt });
    expect(screen.text()).toContain("its runs went on or were stopped");
    await lists({ ...alone, doneAt });
    expect(screen.text()).toContain("its run went on or was stopped");
    await lists({ ...alone, runId: "run-1" });
    expect(screen.text()).toContain("A run stopped: the step “Move it” failed.");
    expect(screen.text()).not.toContain("the same reason");
    await screen.tap("See the run");
    expect(server.navigate).toHaveBeenCalledWith("AutomationRun", {
      environmentId: "mac",
      automationId: "a-1",
      runId: "run-1",
    });
  });

  it("is put away once for two taps, and not when no answer came", async () => {
    await lists(failed);
    using screen = open("run-2:failed");
    server.does["done"] = () => refused(new Error("The connection dropped"));
    await screen.tap("Put away", 2);
    expect(server.sent).toEqual([
      { what: "done", input: { ids: ["run-2:failed"], putAway: true } },
    ]);
    expect(screen.text()).toContain("It was not put away. Try again.");
    expect(badge()).toBe(1);
    server.does = {};
    await screen.tap("Put away");
    await lists({ ...failed, doneAt: at(9, 41) });
    expect(screen.text()).toContain("This message is put away");
    expect(badge()).toBe(0);
  });

  it("names the machine a bot may still be at work on, and asks if it has stopped", async () => {
    const unstopped = {
      ...base,
      id: "run-1:ship:stop",
      step: "ship",
      kind: "message",
      text: "A run was stopped, and a bot may still be at work on Studio.",
      mayStillWork: { machine: "Studio", stepTitle: "Ship" },
    } satisfies Of<"message">;
    await lists(unstopped);
    using screen = open(unstopped.id);
    expect(screen.text()).toContain("The bot of the step “Ship” may still be at work on Studio");
    expect(screen.text()).toContain("Studio has not confirmed that the bot stopped");
    await lists({ ...unstopped, mayStillWork: { ...unstopped.mayStillWork, notAsked: true } });
    expect(screen.text()).toContain("Open that thread on Studio");
    expect(screen.text()).not.toContain("asks again by itself");
    // Putting it away says that the bot has stopped, so the button does too.
    expect(screen.button("Put away")).toBeUndefined();
    await screen.tap("See the run");
    expect(server.navigate).toHaveBeenCalledWith("AutomationRun", {
      environmentId: "mac",
      automationId: "a-1",
      runId: "run-1",
    });
    const workflow = { name: "release", runId: "child-1" };
    await lists({ ...unstopped, mayStillWork: { ...unstopped.mayStillWork, workflow } });
    expect(screen.text()).toContain("“Ship” of the workflow “release” may still be at work");
    expect(screen.button("See the run")).toBeUndefined();
    await screen.tap("Open the workflow's run");
    expect(server.navigate).toHaveBeenCalledWith("WorkflowRun", {
      environmentId: "mac",
      runId: "child-1",
    });
    server.does["done"] = () =>
      refused(new AutomationRunError({ problem: "In English.", code: "stepStarting" }));
    await screen.tap("The bot has stopped, close the step");
    expect(screen.text()).toContain("may be starting there right now, so the step was not closed");
    expect(screen.text()).not.toContain("In English.");
    server.does = {};
    server.sent.length = 0;
    await screen.tap("The bot has stopped, close the step");
    expect(server.sent).toEqual([{ what: "done", input: { ids: [unstopped.id], putAway: true } }]);
    await lists({ ...unstopped, doneAt: at(9, 41) });
    expect(screen.text()).toContain("The step is closed: the bot has stopped, or you said it has.");
  });

  it("no longer says that a run waits for a machine once its message is put away", async () => {
    const waits = {
      ...base,
      id: "run-1:ship:away",
      step: "ship",
      kind: "message",
      text: "A run waits for Studio.",
      waitsFor: { machine: "Studio" },
    } satisfies Of<"message">;
    await lists(waits);
    using screen = open(waits.id);
    expect(screen.text()).toContain("Waiting for Studio, which is off.");
    await lists({ ...waits, doneAt: at(9, 41) });
    expect(screen.text()).toContain("A run waited for Studio, which was off.");
    expect(screen.text()).not.toContain("goes on by itself");
  });

  it("names the project of a watch that lost its account, and where to connect it", async () => {
    await lists({
      ...base,
      id: "watch:linear",
      step: "watch",
      kind: "failure",
      service: "linear",
      trouble: "disconnected",
      items: "issues",
      projects: ["shop"],
      automations: ["Sort issues"],
    });
    using screen = open("watch:linear");
    expect(screen.text()).toContain("Linear is disconnected");
    expect(screen.text()).toContain("“Sort issues” can no longer see the issues in Shop.");
    expect(screen.text()).toContain("This is done on a computer.");
  });
});

describe("another item shown in place of the first", () => {
  const other = { ...failed, id: "run-3:failed", runId: "run-3" };

  it("can be put away while the first one still is", async () => {
    await lists(failed, other);
    let reply: (answer: Reply) => void = () => undefined;
    server.does["done"] = () => new Promise<Reply>((resolve) => (reply = resolve));
    using screen = openFirst(failed.id);
    await screen.tap("Put away");
    screen.show(other.id);
    expect(screen.button("Put away")?.disabled).toBe(false);
    await act(async () => reply(refused(new Error("The connection dropped"))));
    expect(screen.text()).not.toContain("It was not put away");
    await screen.tap("Put away");
    expect(server.sent.map(({ input }) => input)).toEqual([
      { ids: [failed.id], putAway: true },
      { ids: [other.id], putAway: true },
    ]);
  });

  it("does not show why the first answer was not taken", async () => {
    await lists(approval(), approval({ id: "run-4:ask", runId: "run-4" }));
    server.does["answer"] = () => refused(new AutomationRunError({ problem: "Try in a moment." }));
    using screen = openFirst("run-1:ask");
    await screen.tap("Post");
    expect(screen.text()).toContain("Try in a moment.");
    screen.show("run-4:ask");
    expect(screen.button("Post")).toBeDefined();
    expect(screen.text()).not.toContain("Try in a moment.");
  });

  it("is not told by the first one when no list has it", () => {
    using screen = openFirst("run-1:ask");
    screen.show("run-9:ask");
    expect(screen.text()).toContain("This item no longer exists.");
    expect(screen.text()).not.toContain("Post this review");
    expect(screen.text()).not.toContain("no longer waits for you");
    server.isAway = true;
    screen.render();
    expect(screen.text()).toContain("macbook is offline. Try again when it answers.");
  });
});

it("lists requests newest first, with who waits and why", async () => {
  await lists(failed, approval());
  using screen = inbox();
  const text = screen.text();
  expect(text.indexOf("Post this review")).toBeLessThan(text.indexOf("the step “Move it” failed"));
  expect(text).toContain("Review new PRs · acme/shop#42");
  expect(text).toContain("Juno waits for your approval to go on.");
  expect(text).toContain("Linear did not answer.");
  const row = screen.page.querySelector<HTMLButtonElement>("[aria-label^='Review new PRs']");
  await act(async () => row?.click());
  expect(server.navigate).toHaveBeenCalledWith({
    name: "InboxItem",
    params: { environmentId: EnvironmentId.make("mac"), itemId: "run-1:ask" },
  });
});
