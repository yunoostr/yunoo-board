import type { ThreadFeedMessage } from "@yunoo/client-runtime/work-log/thread-feed";
import {
  BotAnswerInPlaceError,
  BotId,
  type BotMessage,
  BotMessageId,
  botMailThreadMessageId,
  EnvironmentId,
  IsoDateTime,
  MessageId,
  ThreadId,
} from "@yunoo/contracts";
import { Cause } from "effect";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, type ReactNode, useImperativeHandle, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => (
  <div>{props.children}</div>
));
const state = vi.hoisted(() => ({
  clock: 0,
  known: true,
  mail: [] as ReadonlyArray<object>,
  answer: null as ((result: object) => void) | null,
  sent: [] as object[],
  folded: [] as string[],
  spoken: [] as string[],
  writing: [] as boolean[],
}));

vi.mock("react-native", () => ({
  AccessibilityInfo: {
    announceForAccessibility: (text: string) => void state.spoken.push(text),
  },
  AppState: { addEventListener: () => undefined },
  Keyboard: { dismiss: () => undefined },
  View: Box,
  Pressable: (props: {
    readonly accessibilityLabel?: string;
    readonly disabled?: boolean;
    readonly onPress?: () => void;
    readonly children?: ReactNode;
  }) => (
    <button aria-label={props.accessibilityLabel} disabled={props.disabled} onClick={props.onPress}>
      {props.children}
    </button>
  ),
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  const Words = (props: { readonly children?: ReactNode }) => <>{props.children}</>;
  return {
    ...gt,
    T: Words,
    Var: Words,
    useGT: () => sourceGT,
    useMessages: () => gt.mFallback,
    useLocale: () => "en",
  };
});
vi.mock("expo-haptics", () => ({ selectionAsync: async () => undefined }));
vi.mock("../../components/BotFace", () => ({ BotFace: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
// Like the native one, the field keeps its own text.
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
  AppTextInput: (props: {
    readonly ref?: React.Ref<{ setNativeProps: (props: { text: string }) => void }>;
    readonly accessibilityLabel: string;
    readonly defaultValue: string;
    readonly editable: boolean;
    readonly onChangeText: (text: string) => void;
    readonly onFocus: () => void;
  }) => {
    const [text, setText] = useState(props.defaultValue);
    useImperativeHandle(props.ref, () => ({
      setNativeProps: (next: { readonly text: string }) => setText(next.text),
    }));
    return (
      <input
        aria-label={props.accessibilityLabel}
        value={text}
        disabled={!props.editable}
        onFocus={props.onFocus}
        onChange={(event) => {
          setText(event.currentTarget.value);
          props.onChangeText(event.currentTarget.value);
        }}
      />
    );
  },
}));
vi.mock("../NdText", () => ({
  NdText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
  useNewDesignTextStyle: () => ({ fontSize: 17, lineHeight: 23 }),
}));
vi.mock("../useLargeText", () => ({ useLargeText: () => false }));
vi.mock("./UnsentText", () => ({
  UnsentText: (props: { readonly text: string; readonly onErase: () => void }) => (
    <q onClick={props.onErase}>{props.text}</q>
  ),
}));
vi.mock("../../native/messageTextPress", async () => ({
  MessageTextPressContext: (await import("react")).createContext(null),
}));
vi.mock("../../features/threads/MessageActions", () => ({
  MessageReactionPill: () => null,
  MessageActions: Box,
}));
vi.mock("../../features/threads/thread-work-log", () => ({
  ThreadDisclosureChevron: () => null,
}));
vi.mock("../../features/threads/BotMailText", () => ({ BotMailText: Box, RowLink: () => null }));
vi.mock("../../features/threads/useOpenLinkedThread", () => ({
  useOpenLinkedThread: () => () => undefined,
}));
vi.mock("../../lib/copyTextWithHaptic", () => ({ tryCopyTextWithHaptic: async () => true }));
vi.mock("../../state/bot-directory", () => ({
  useEnvironmentBots: () => [
    { id: "lea", name: "Léa" },
    { id: "felix", name: "Félix" },
  ],
}));
vi.mock("../../state/bot-requests", () => ({
  useBotMail: () => state.mail,
  useBotRequests: () =>
    state.mail.slice(0, 1).map((message) => ({
      message,
      reply: state.mail[1] ?? null,
      outcome: state.mail[1] === undefined ? "waiting" : "answered",
      task: { kind: "working" },
    })),
}));
vi.mock("../../state/entities", () => ({
  useQuietThreadShell: () => null,
  useThreadShell: () => null,
  useServerConfigs: () =>
    new Map([["env", { environment: { capabilities: { botAnswerInPlace: state.known } } }]]),
}));
vi.mock("../../state/bot-mail", () => ({
  botMailEnvironment: { answerInPlace: { permissionAtom: () => MAY_ANSWER } },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => (sent: object) => {
    state.sent.push(sent);
    return new Promise<object>((resolve) => (state.answer = resolve));
  },
}));
vi.mock("expo-file-system", () => ({
  Paths: { document: "" },
  Directory: class {
    create() {}
  },
  File: class {
    readonly exists = false;
  },
}));
vi.mock("../../lib/atomic-file", () => ({ writeFileAtomically: async () => undefined }));
vi.mock("./answerGuard", async (original) => {
  const actual = await original<typeof import("./answerGuard")>();
  return { ...actual, makeAnswerGuard: () => actual.makeAnswerGuard(() => state.clock) };
});

import { RegistryContext } from "@effect/atom-react";
import { type BotMailFeedView, BotMailMessage } from "../../features/threads/BotMailRows";
import { BotRequestsLine } from "../../features/threads/BotRequestRows";
import { appAtomRegistry } from "../../state/atom-registry";
import { readQuestionAnswers } from "../../state/question-answers";

const MAY_ANSWER = Atom.make(true);
const environmentId = EnvironmentId.make("env");
const FROM_LEA = ThreadId.make("from-lea");
const TASK = ThreadId.make("task-felix");
const AT = Schema.decodeSync(IsoDateTime)("2026-12-31T09:00:00.000Z");

let count = 0;
let question: BotMessage;
let message: ThreadFeedMessage;
const reply = (body: string, more: Partial<BotMessage> = {}): BotMessage => ({
  ...question,
  id: BotMessageId.make(`${question.id}-reply`),
  type: "reply",
  fromBotId: question.toBotId,
  fromThreadId: TASK,
  toBotId: question.fromBotId,
  toThreadId: FROM_LEA,
  body,
  inReplyTo: question.id,
  ...more,
});

let container: HTMLDivElement;
let root: Root;

function Feed(props: {
  readonly here: ThreadId;
  readonly children: (feed: BotMailFeedView) => ReactNode;
}) {
  const [expanded, setExpanded] = useState<Readonly<Record<string, boolean>>>({});
  return props.children({
    environmentId,
    threadRef: { environmentId, threadId: props.here },
    botId: BotId.make(props.here === TASK ? "felix" : "lea"),
    newDesign: true,
    contentWidth: 360,
    iconColor: "gray",
    formatTime: () => "09:00",
    expanded,
    onToggle: ({ ids, open }) => setExpanded((known) => ({ ...known, [ids[0]]: open })),
    onSeeQuestion: () => undefined,
    inPlace: {
      offline: false,
      onWritingChange: (_field, writing) => void state.writing.push(writing),
      onFieldLayout: () => undefined,
    },
    onFold: (rowId) => void state.folded.push(rowId),
    renderBody: (text) => <p>{text}</p>,
  });
}
const render = (children: ReactNode) =>
  act(async () =>
    root.render(<RegistryContext value={appAtomRegistry}>{children}</RegistryContext>),
  );
const inTask = (mailState: "waiting" | "answered" = "waiting") => (
  <Feed key="task" here={TASK}>
    {(feed) => (
      <BotMailMessage feed={feed} message={message} state={mailState} fallback={() => null} />
    )}
  </Feed>
);
const inThread = () => (
  <Feed key="thread" here={FROM_LEA}>
    {(feed) => (
      <BotRequestsLine
        feed={feed}
        row={{
          type: "bot-requests",
          id: "asked",
          createdAt: AT,
          runId: null,
          historyEndOrdinal: 1,
          requests: [{ messageId: question.id, to: "felix", type: "question" }],
          replies: new Map(),
        }}
      />
    )}
  </Feed>
);
const button = (label: string) =>
  [...container.querySelectorAll("button")].find(
    (one) => one.ariaLabel === label || one.textContent === label,
  );
/** Past the moment in which a press may be for what stood there before. */
const press = (label: string, wait = 1_000) =>
  act(async () => {
    state.clock += wait;
    const found = button(label);
    if (found === undefined) throw new Error(`No ${label} in ${container.textContent}`);
    found.click();
  });
const field = () => container.querySelector<HTMLInputElement>("input");
const type = (text: string) =>
  act(async () => {
    const input = field();
    if (input === null) throw new Error("No field");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const settle = (result: object) => act(async () => state.answer?.(result));
const refuse = (reason: BotAnswerInPlaceError["reason"]) =>
  settle(
    AsyncResult.failure(Cause.fail(new BotAnswerInPlaceError({ reason, message: "It failed." }))),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  count += 1;
  const id = BotMessageId.make(`q${count}`);
  question = {
    id,
    exchangeId: id,
    type: "question",
    fromBotId: BotId.make("lea"),
    fromThreadId: FROM_LEA,
    toBotId: BotId.make("felix"),
    toThreadId: TASK,
    subject: "The poster",
    body: "Which size?",
    links: {},
    inReplyTo: null,
    createdAt: AT,
    status: "delivered",
  };
  message = {
    id: MessageId.make(botMailThreadMessageId(id)),
    role: "user",
    text: "",
    attachments: [],
    runId: null,
    sourceThreadId: TASK,
    visibility: "local",
    streaming: false,
    createdAt: AT,
    updatedAt: AT,
  };
  Object.assign(state, {
    known: true,
    mail: [question],
    answer: null,
    sent: [],
    folded: [],
    spoken: [],
    writing: [],
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("answers in place of a bot from its task, once, then folds to a line", async () => {
  await render(inTask());
  expect(container.textContent).toContain("Félix has not answered yet.");
  await press("Answer in its place");
  expect(container.textContent).toContain(
    "Léa will get your answer instead of the one from Félix.",
  );
  // The second press of a pair does not close what the first one opened.
  await press("Let Félix answer", 50);
  expect(field()?.ariaLabel).toBe("Your answer, for Léa");
  await type("  A3, please ");
  await press("Send");
  await press("Sending");
  expect(state.sent).toEqual([
    { environmentId, input: { messageId: question.id, text: "A3, please" } },
  ]);
  expect(field()?.disabled).toBe(true);
  expect(button("Let Félix answer")?.disabled).toBe(true);

  state.folded = [];
  state.mail = [question, reply("A3, please", { fromOwner: true })];
  await settle(AsyncResult.success(undefined));
  await render(inTask("answered"));
  expect(button("You answered Léa in place of Félix: A3, please")).toBeDefined();
  expect(field()).toBeNull();
  expect(container.querySelector("q")).toBeNull();
  // The list held its place first, and the screen reader was told.
  expect(state.folded).toEqual([message.id]);
  expect(state.spoken).toEqual(["You answered Léa in place of Félix: A3, please"]);
  await press("You answered Léa in place of Félix: A3, please");
  expect(container.textContent).toContain("Your answer");
});

it("shares what is typed between the task and the thread that asked", async () => {
  await render(
    <>
      {inTask()}
      {inThread()}
    </>,
  );
  await press("I asked Félix: The poster");
  await press("Answer in its place");
  const fields = () => [...container.querySelectorAll("input")];
  expect(fields()).toHaveLength(2);
  await type("A3");
  expect(fields().map(({ value }) => value)).toEqual(["A3", "A3"]);
});

it("keeps the words begun when the bot answered first", async () => {
  await render(inThread());
  await press("I asked Félix: The poster");
  await press("Answer in its place");
  await type("A3");
  await press("Send");
  await refuse("answered");
  state.mail = [question, reply("A2 is enough.")];
  await render(inThread());
  expect(button("Félix answered Léa before you: A2 is enough")).toBeDefined();
  const kept = container.querySelector("q");
  expect(kept?.textContent).toBe("A3");
  await act(async () => kept?.click());
  expect(container.querySelector("q")).toBeNull();
  expect(Object.keys(readQuestionAnswers().drafts)).not.toContain(`in-place:env:${question.id}`);
});

it.each(["answered", "closed", "failed"] as const)(
  "gives the field back when the answer is refused as %s",
  async (reason) => {
    await render(inTask());
    await press("Answer in its place");
    await type("A3");
    await press("Send");
    await refuse(reason);
    expect(field()?.disabled).toBe(false);
    expect(field()?.value).toBe("A3");
    await press("Send");
    expect(state.sent).toHaveLength(2);
  },
);

it("offers no answer to an older server", async () => {
  state.known = false;
  await render(inTask());
  expect(container.textContent).toContain("Which size?");
  expect(button("Answer in its place")).toBeUndefined();
  await render(inThread());
  await press("I asked Félix: The poster");
  expect(container.textContent).toContain("Which size?");
  expect(button("Answer in its place")).toBeUndefined();
});
