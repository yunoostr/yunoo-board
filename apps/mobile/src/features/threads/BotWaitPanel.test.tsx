import { RegistryContext } from "@effect/atom-react";
import type { OpenBotRequest } from "@yunoo/client-runtime/state/botRequestAtoms";
import type { AtomCommandResult } from "@yunoo/client-runtime/state/runtime";
import {
  BotId,
  type BotMessage,
  BotMessageId,
  EnvironmentId,
  InboxItemId,
  type InboxQuestionItem,
  IsoDateTime,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  requests: [] as ReadonlyArray<object>,
  question: null as object | null,
  mayOperate: true,
  arrived: true,
  calls: [] as Array<{ readonly command: string; readonly input: object }>,
  answer: (): Promise<object> => Promise.resolve({}),
  opened: [] as string[],
  said: [] as string[],
  saved: [] as string[],
  keyboardHidden: 0,
}));
const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => (
  <div>{props.children}</div>
));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return {
    ...gt,
    useGT: () => sourceGT,
    useMessages: () => gt.mFallback,
    useLocale: () => "en",
  };
});
vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: (text: string) => state.said.push(text) },
  Keyboard: {
    dismiss: () => {
      state.keyboardHidden += 1;
    },
  },
  View: Box,
  ScrollView: Box,
  Pressable: (props: {
    readonly accessibilityLabel?: string;
    readonly accessibilityState?: { readonly expanded?: boolean };
    readonly disabled?: boolean;
    readonly children?: ReactNode;
    readonly onPress?: () => void;
  }) => (
    <button
      aria-label={props.accessibilityLabel}
      aria-expanded={props.accessibilityState?.expanded}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: Box },
  FadeIn: { duration: () => undefined },
  useAnimatedStyle: () => ({}),
}));
vi.mock("../../components/BotFace", () => ({ BotFace: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: Box,
  AppTextInput: (props: {
    readonly accessibilityLabel?: string;
    readonly defaultValue?: string;
    readonly onChangeText?: (text: string) => void;
  }) => (
    <input
      aria-label={props.accessibilityLabel}
      defaultValue={props.defaultValue}
      onInput={(event) => props.onChangeText?.(event.currentTarget.value)}
    />
  ),
}));
vi.mock("../../components/ui/ControlPill", () => ({
  ControlPill: (props: {
    readonly accessibilityLabel: string;
    readonly disabled?: boolean;
    readonly onPress?: () => void;
  }) => (
    <button
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
}));
vi.mock("./QuestionParts", () => ({
  QuestionText: (props: { readonly markdown: string }) => <p>{props.markdown}</p>,
  QuestionOption: () => null,
}));
vi.mock("../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-12-29T09:12:00.000Z"),
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: { readonly markdown: string }) => <p>{props.markdown}</p>,
}));
vi.mock("../../native/useOpenPullRequest", () => ({ useOpenPullRequest: () => () => undefined }));
vi.mock("../files/FileMarkdownPreview", () => ({ useMarkdownPreviewStyles: () => ({}) }));
vi.mock("./useOpenLinkedThread", () => ({
  useOpenLinkedThread:
    () =>
    ({ threadId }: { readonly threadId: string }) =>
      state.opened.push(threadId),
}));
vi.mock("../../state/bot-directory", () => ({
  useEnvironmentBots: () => [
    { id: "felix", name: "Félix" },
    { id: "marin", name: "Marin" },
  ],
}));
vi.mock("../../state/bot-mail", async () => {
  const reactivity = await import("effect/reactivity");
  return {
    botMailEnvironment: {
      handleSilentTask: {
        name: "silent",
        permissionAtom: () => reactivity.Atom.make(() => state.mayOperate),
      },
    },
  };
});
vi.mock("../../state/bot-requests", () => ({
  useBotMailArrived: () => state.arrived,
  useBotRequests: () => state.requests,
  useBotQuestion: (_environmentId: string, requestId: string | null) =>
    requestId === null ? null : state.question,
}));
vi.mock("../../state/entities", () => ({
  useQuietThreadShell: () => ({ archivedAt: null }),
  useThreadShell: () => null,
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => state.mayOperate }));
vi.mock("../../state/inbox", async () => import("../../state/inbox-decision"));
vi.mock("../../state/threads", () => ({
  threadEnvironment: { respondToUserInput: { name: "answer" } },
}));
vi.mock("../../state/preferences", async () => {
  const reactivity = await import("effect/reactivity");
  return {
    mobilePreferencesAtom: reactivity.Atom.make(() =>
      reactivity.AsyncResult.success({ threadsWaitingOnBots: state.saved }),
    ),
    saveMobilePreferences: { name: "save" },
  };
});
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    ({ name }: { readonly name: string }) =>
    async ({ input }: { readonly input: object }) => {
      if (name === "save") return;
      state.calls.push({ command: name, input });
      return state.answer();
    },
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { BotWaitPanel } from "./BotWaitPanel";

const environmentId = EnvironmentId.make("env");
const AT = Schema.decodeSync(IsoDateTime)("2026-12-29T09:00:00.000Z");
const request = (to: string, extra: Partial<OpenBotRequest> = {}): OpenBotRequest => {
  const message: BotMessage = {
    id: BotMessageId.make(`${thread}-${to}`),
    type: "question",
    fromBotId: BotId.make("lea"),
    fromThreadId: ThreadId.make(thread),
    toBotId: BotId.make(to),
    toThreadId: ThreadId.make(`task-${to}`),
    subject: "The poster",
    body: "Which size?",
    links: {},
    inReplyTo: null,
    exchangeId: BotMessageId.make("exchange"),
    createdAt: AT,
    status: "delivered",
  };
  return {
    message,
    reply: null,
    outcome: "waiting",
    task: { kind: "working" },
    needsYou: null,
    askedAt: null,
    questionId: null,
    silentSince: null,
    ...extra,
  };
};
const asking = (to: string) => {
  const requestId = RuntimeRequestId.make(`${thread}-ask`);
  const question: InboxQuestionItem = {
    id: InboxItemId.make(`${thread}-item`),
    botId: BotId.make(to),
    projectId: ProjectId.make("garden"),
    title: "The poster",
    summary: "",
    createdAt: AT,
    readAt: null,
    doneAt: null,
    kind: "question",
    requestId,
    threadId: ThreadId.make(`task-${to}`),
    responseCapability: "live",
    questions: [
      {
        id: "q1",
        header: "Paper",
        question: "Does the paper count in the price?",
        options: [
          { label: "Yes", description: "" },
          { label: "No", description: "" },
        ],
      },
    ],
  };
  state.question = question;
  return request(to, { task: { kind: "input" }, needsYou: requestId, questionId: requestId });
};

let thread = "";
let count = 0;
let container: HTMLDivElement;
let root: Root;
let now = 0;

type Props = Partial<Parameters<typeof BotWaitPanel>[0]>;
const show = async (requests: ReadonlyArray<OpenBotRequest>, props: Props = {}) => {
  state.requests = requests;
  await act(async () =>
    root.render(
      <RegistryContext value={appAtomRegistry}>
        <BotWaitPanel
          threadRef={{ environmentId, threadId: ThreadId.make(thread) }}
          workspaceRoot={null}
          yieldsTo={null}
          detached={false}
          composing={false}
          keyboardVisible={false}
          room={{ value: 400 } as Parameters<typeof BotWaitPanel>[0]["room"]}
          onInputFocusChange={() => undefined}
          {...props}
        />
      </RegistryContext>,
    ),
  );
  // The rows have stood there for a moment.
  now += 1_000;
};
const buttons = () => [...container.querySelectorAll("button")];
const button = (label: string) => {
  const found = buttons().find(
    (candidate) => (candidate.ariaLabel ?? candidate.textContent) === label,
  );
  if (found === undefined) throw new Error(`No ${label} in ${container.textContent}`);
  return found;
};
const press = (label: string, times = 1) =>
  act(async () => {
    const found = button(label);
    for (let index = 0; index < times; index += 1) found.click();
  });
const isOpen = () => buttons()[0]?.getAttribute("aria-expanded") === "true";
const success = async () => AsyncResult.success(undefined);
const failure = async (): Promise<AtomCommandResult<void, Error>> =>
  AsyncResult.failure(Cause.fail(new Error("Not connected")));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(performance, "now").mockImplementation(() => now);
  // The registry keeps what each thread's panel was last told.
  thread = `thread-${(count += 1)}`;
  container = document.createElement("div");
  root = createRoot(container);
  Object.assign(state, {
    requests: [],
    question: null,
    mayOperate: true,
    arrived: true,
    calls: [],
    answer: success,
    opened: [],
    said: [],
    saved: [],
    keyboardHidden: 0,
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("holds on one line until it is pressed, and starts so again for the next wait", async () => {
  await show([request("felix"), request("marin")]);
  expect(isOpen()).toBe(false);
  expect(container.textContent).toBe("2 replies expected");
  await press("2 replies expected");
  expect(isOpen()).toBe(true);
  expect(container.textContent).toContain("I'm waiting for Félix and Marin");
  // Another bot asked along with them does not close it.
  const later = request("marin");
  await show([
    request("felix"),
    { ...later, message: { ...later.message, id: BotMessageId.make("later") } },
  ]);
  expect(isOpen()).toBe(true);
  await show([]);
  expect(container.textContent).toBe("");
  await show([{ ...later, message: { ...later.message, id: BotMessageId.make("next") } }]);
  expect(isOpen()).toBe(false);
});

it("opens for a blocked bot, and stays closed once the person closed it on that question", async () => {
  await show([request("felix"), asking("marin")]);
  expect(isOpen()).toBe(true);
  expect(container.textContent).toContain("Does the paper count in the price?");
  await press("Marin needs you");
  expect(isOpen()).toBe(false);
  await show([request("felix"), asking("marin")]);
  expect(isOpen()).toBe(false);
  await show([request("felix"), { ...asking("marin"), needsYou: "another question" }]);
  expect(isOpen()).toBe(true);
});

it("sends an answer once, however often it is pressed, and locks the others meanwhile", async () => {
  let arrive: (result: object) => void = () => undefined;
  state.answer = () =>
    new Promise((resolve) => {
      arrive = resolve;
    });
  await show([asking("marin")]);
  await press("Yes", 2);
  now += 1_000;
  expect(button("No").disabled).toBe(true);
  await press("No");
  expect(state.calls).toEqual([
    {
      command: "answer",
      input: {
        threadId: "task-marin",
        requestId: `${thread}-ask`,
        answers: { q1: "Yes" },
      },
    },
  ]);
  await act(async () => arrive(AsyncResult.success(undefined)));
  // Until the server says the bot no longer asks, nothing can be sent again.
  expect(button("Yes").disabled).toBe(true);
});

it("gives the answers back with the reason when the answer was not sent", async () => {
  state.answer = failure;
  await show([asking("marin")]);
  await press("Yes");
  expect(container.textContent).toContain("Not connected");
  expect(button("Yes").disabled).toBe(false);
});

it("keeps what was written when the panel closes, and sends it", async () => {
  await show([asking("marin")]);
  await press("Another answer");
  const field = () => container.querySelector("input")!;
  await act(async () => {
    field().value = "Only the ink";
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Marin needs you");
  expect(container.querySelector("input")).toBeNull();
  await press("Marin needs you");
  expect(field().value).toBe("Only the ink");
  now += 1_000;
  await press("Send the answer to Marin", 2);
  expect(state.calls).toMatchObject([{ input: { answers: { q1: "Only the ink" } } }]);
  // Sent, it stays there until the bot no longer asks.
  expect(field().value).toBe("Only the ink");
  expect(button("Send the answer to Marin").disabled).toBe(true);
});

it("shows the question without the answers to who may only read", async () => {
  state.mayOperate = false;
  await show([asking("marin")]);
  expect(container.textContent).toContain("Does the paper count in the price?");
  expect(buttons().map((found) => found.textContent)).toEqual([
    "Marin needs you",
    "Open Marin's task",
  ]);
  await show([request("felix", { silentSince: AT })]);
  await press("Félix stopped responding");
  expect(container.textContent).toContain("No news for 12 min");
  expect(buttons()).toHaveLength(1);
});

it("sends to the bot's task for a permission, which the panel never gives", async () => {
  await show([request("marin", { task: { kind: "approval" }, needsYou: "approval" })]);
  expect(container.textContent).toContain("Waits for your approval");
  expect(buttons()).toHaveLength(2);
  await press("Open Marin's task");
  expect(state.opened).toEqual(["task-marin"]);
});

it("wakes a silent bot once, even when the panel is closed and opened meanwhile", async () => {
  let arrive: (result: object) => void = () => undefined;
  state.answer = () =>
    new Promise((resolve) => {
      arrive = resolve;
    });
  await show([request("felix", { silentSince: AT })]);
  // It asks nothing of the person: the line says it, and the panel stays closed.
  expect(isOpen()).toBe(false);
  await press("Félix stopped responding");
  now += 1_000;
  await press("Relaunch", 2);
  await press("Félix stopped responding");
  await press("Félix stopped responding");
  now += 1_000;
  expect(button("Relaunch").disabled).toBe(true);
  expect(button("Continue without").disabled).toBe(true);
  expect(state.calls).toEqual([
    {
      command: "silent",
      input: { action: "relaunch", messageId: `${thread}-felix`, silentSince: AT },
    },
  ]);
  await act(async () => arrive(AsyncResult.success(undefined)));
  expect(state.said).toEqual(["Relaunching Félix"]);
});

it("holds on one line while the person writes a message, and puts the keyboard away to open", async () => {
  await show([asking("marin")], { composing: true, keyboardVisible: true });
  expect(isOpen()).toBe(false);
  expect(container.textContent).toBe("Marin needs you");
  await press("Marin needs you");
  expect(state.keyboardHidden).toBe(1);
  await show([asking("marin")]);
  expect(isOpen()).toBe(true);
});

it("leaves the place to what the thread itself asks, and can still be opened", async () => {
  await show([asking("marin")], { yieldsTo: "own-question" });
  expect(isOpen()).toBe(false);
  await press("Marin needs you");
  expect(isOpen()).toBe(true);
  await show([asking("marin")], { yieldsTo: "next-question" });
  expect(isOpen()).toBe(false);
});

it("keeps its place while the mail loads, for a thread that waited when last open", async () => {
  state.arrived = false;
  await show([]);
  expect(container.innerHTML).toBe("");
  state.saved = [`${environmentId}:${thread}`];
  await act(async () => root.unmount());
  root = createRoot(container);
  await show([]);
  expect(container.innerHTML).not.toBe("");
  expect(container.textContent).toBe("");
});
