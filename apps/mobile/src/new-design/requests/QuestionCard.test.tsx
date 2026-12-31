import type { ThreadPendingUserInput } from "@yunoo/client-runtime/state/thread-requests";
import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import {
  BotId,
  CommandId,
  EnvironmentId,
  OrchestrationV2DispatchCommandError,
  QUESTION_ALREADY_ANSWERED_MESSAGE,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => (
  <div>{props.children}</div>
));
const state = vi.hoisted(() => ({
  clock: 0,
  mayAnswer: true,
  answer: null as ((result: object) => void) | null,
  sent: [] as object[],
}));

vi.mock("react-native", () => ({
  AppState: { addEventListener: () => undefined },
  Keyboard: { dismiss: () => undefined },
  View: Box,
  Pressable: (props: {
    readonly accessibilityLabel?: string;
    readonly accessibilityState?: { readonly busy?: boolean };
    readonly disabled?: boolean;
    readonly onPress?: () => void;
    readonly children?: ReactNode;
  }) => (
    <button
      aria-label={props.accessibilityLabel}
      aria-busy={props.accessibilityState?.busy}
      disabled={props.disabled}
      onClick={props.onPress}
    >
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
  };
});
vi.mock("expo-haptics", () => ({ selectionAsync: async () => undefined }));
vi.mock("./AskTextWidth", () => ({ AskTextWidth: Box }));
vi.mock("./UnsentText", () => ({
  UnsentText: (props: { readonly text: string }) => <q>{props.text}</q>,
}));
vi.mock("../../components/BotFace", () => ({ BotFace: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../NdText", () => ({
  NdText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
  useNewDesignTextStyle: () => ({ fontSize: 17, lineHeight: 23 }),
}));
vi.mock("../NdIcon", () => ({ NdIcon: () => null }));
vi.mock("../NdRow", () => ({ NdRow: () => null }));
vi.mock("../useLargeText", () => ({ useLargeText: () => false }));
vi.mock("../chat/ChatSheet", () => ({ ChatSheet: Box }));
vi.mock("../chat/chatContext", () => ({ useCloseChatSheet: () => () => undefined }));
vi.mock("../../features/threads/QuestionParts", () => ({
  QuestionText: (props: { readonly markdown: string }) => <p>{props.markdown}</p>,
}));
vi.mock("../../features/threads/QuestionAttachments", () => ({
  QuestionAttachments: (props: {
    readonly value: string;
    readonly disabled: boolean;
    readonly onChangeText: (text: string) => void;
    readonly chatField: {
      readonly accessibilityLabel: string;
      readonly draw: (parts: object) => ReactNode;
    };
  }) =>
    props.chatField.draw({
      strip: null,
      onPick: () => undefined,
      input: (
        <input
          aria-label={props.chatField.accessibilityLabel}
          value={props.value}
          disabled={props.disabled}
          onChange={(event) => props.onChangeText(event.currentTarget.value)}
        />
      ),
    }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => state.mayAnswer }));
vi.mock("../../state/threads", () => ({
  threadEnvironment: { respondToUserInput: "respond", dismissUserInput: "dismiss" },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => (sent: object) => {
    state.sent.push(sent);
    return new Promise<object>((resolve) => (state.answer = resolve));
  },
}));
vi.mock("../../state/entities", () => ({ useServerConfigs: () => new Map() }));
vi.mock("../../state/question-answer-parts", async () => {
  const { buildPendingUserInputAnswers } =
    await import("@yunoo/client-runtime/state/pending-user-input");
  const { readQuestionAnswers, questionAnswersAtom } = await import("../../state/question-answers");
  const { useAtomValue } = await import("@effect/atom-react");
  const { userInputDraftKey: keyOf } = await import("@yunoo/client-runtime/state/thread-requests");
  type Asked = Parameters<typeof import("../../state/question-answer-parts").readAnswerDrafts>[0];
  const read = (asked: Asked) =>
    readQuestionAnswers().drafts[keyOf(asked.environmentId, asked.threadId, asked.requestId)] ?? {};
  return {
    clearAnswerFiles: vi.fn(),
    readAnswerDrafts: read,
    readAnswerFiles: () => ({ ready: true }),
    useAnswerDrafts: (asked: Asked) => {
      useAtomValue(questionAnswersAtom);
      const drafts = read(asked);
      return { drafts, answers: buildPendingUserInputAnswers(asked.questions, drafts) };
    },
  };
});
vi.mock("../../state/question-attachment-preparation", () => ({
  moveQuestionAttachmentsToThread: () => true,
}));
vi.mock("../../state/question-attachments", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    questionAttachmentDraftKey: (...parts: ReadonlyArray<string>) => parts.join(":"),
    questionAttachmentPreparationAtom: Atom.make({}),
  };
});
vi.mock("../../state/use-composer-drafts", () => ({
  getComposerDraftSnapshot: () => ({ text: "", attachments: [] }),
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
import { appAtomRegistry } from "../../state/atom-registry";
import { endAnswer, forgetAnswerDraft, readQuestionAnswers } from "../../state/question-answers";
import { QuestionCard, type QuestionCardProps } from "./QuestionCard";

const environmentId = EnvironmentId.make("env");
const threadId = ThreadId.make("task-nour");
const requestId = RuntimeRequestId.make("glaze");
const KEY = userInputDraftKey(environmentId, threadId, requestId);
const color = {
  id: "color",
  header: "Color",
  question: "Which glaze for the bowls?",
  multiSelect: false,
  options: [
    { label: "Celadon", description: "Pale green" },
    { label: "Ash", description: "Grey" },
  ],
};
const question: ThreadPendingUserInput = {
  requestId,
  createdAt: "2026-12-31T09:00:00.000Z",
  questions: [color],
  dismissible: false,
  responseCapability: "live",
};

let container: HTMLDivElement;
let root: Root;
const show = (more: Partial<QuestionCardProps> = {}) =>
  act(async () =>
    root.render(
      <RegistryContext value={appAtomRegistry}>
        <QuestionCard
          question={question}
          threadRef={{ environmentId, threadId }}
          bot={null}
          name="Nour"
          waitedIn="env:here"
          time="09:00"
          workspaceRoot={null}
          offline={false}
          machine="Kiln"
          headRef={null}
          onWritingChange={() => undefined}
          onFieldLayout={() => undefined}
          {...more}
        />
      </RegistryContext>,
    ),
  );
const button = (label: string) => {
  const found = [...container.querySelectorAll("button")].find((each) =>
    (each.ariaLabel ?? each.textContent).startsWith(label),
  );
  if (found === undefined) throw new Error(`No ${label} in ${container.textContent}`);
  return found;
};
const press = (label: string) => act(async () => button(label).click());
const field = () => container.querySelector("input")!;
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
const finish = (result: object) => act(async () => state.answer!(result));
const refused = (message: string) =>
  AsyncResult.failure(
    Cause.fail(
      new OrchestrationV2DispatchCommandError({
        commandId: CommandId.make("answer"),
        commandType: "runtime-request.respond",
        message,
      }),
    ),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  Object.assign(state, { clock: 0, mayAnswer: true, answer: null, sent: [] });
  endAnswer(KEY, null);
  forgetAnswerDraft(KEY);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("sends a choice once, however often it is pressed", async () => {
  await show();
  // Just drawn: this press was for what stood there before.
  await press("Celadon");
  expect(state.sent).toEqual([]);
  state.clock = 1_000;
  await press("Celadon");
  state.clock = 2_000;
  await press("Ash");
  await press("Celadon");
  expect(state.sent).toEqual([
    { environmentId, input: { threadId, requestId, answers: { color: "Celadon" } } },
  ]);
  expect(button("Celadon").getAttribute("aria-busy")).toBe("true");
  expect(button("Ash").disabled).toBe(true);
});

it("keeps what was typed when the answer did not go, and sends it again", async () => {
  await show();
  await type("Ash glaze");
  state.clock = 1_000;
  await press("Send");
  expect(field().disabled).toBe(true);
  await finish(AsyncResult.failure(Cause.fail(new Error("socket closed"))));
  expect(field().value).toBe("Ash glaze");
  expect(field().disabled).toBe(false);
  expect(container.textContent).toContain("Nothing is lost: send it again");
  state.clock = 2_000;
  await press("Send");
  expect(state.sent).toHaveLength(2);
  await finish(AsyncResult.success(undefined));
  expect(readQuestionAnswers().drafts[KEY]).toBeUndefined();
  expect(readQuestionAnswers().unsent[KEY]).toBeUndefined();
});

it("keeps the text to copy or erase when another device answered first", async () => {
  await show();
  await type("Ash glaze");
  state.clock = 1_000;
  await press("Send");
  await finish(refused(QUESTION_ALREADY_ANSWERED_MESSAGE));
  expect(readQuestionAnswers().unsent[KEY]).toEqual({ color: ["Ash glaze"] });
  state.clock = 2_000;
  expect(button("Send").disabled).toBe(true);
  expect(state.sent).toHaveLength(1);
});

it("lets one write while the machine is away, and send nothing", async () => {
  await show({ offline: true });
  await type("Ash glaze");
  expect(field().value).toBe("Ash glaze");
  expect(button("Send").disabled).toBe(true);
  expect(button("Celadon").disabled).toBe(true);
  expect(container.textContent).toContain("Kiln does not respond");
  await show();
  expect(field().value).toBe("Ash glaze");
  expect(button("Send").disabled).toBe(false);
});

it("asks the questions of a request in turn, and sends them together", async () => {
  await show({
    question: {
      ...question,
      questions: [color, { ...color, id: "coats", question: "How many coats?", options: [] }],
    },
  });
  expect(container.textContent).toContain("1 of 2");
  expect(button("Next question").disabled).toBe(true);
  state.clock = 1_000;
  await press("Celadon");
  state.clock = 2_000;
  await press("Next question");
  expect(container.textContent).toContain("How many coats?");
  await type("Two");
  state.clock = 3_000;
  await press("Send");
  expect(state.sent).toMatchObject([{ input: { answers: { color: "Celadon", coats: "Two" } } }]);
});

it("only shows the question to a device that may not answer", async () => {
  state.mayAnswer = false;
  await show({ bot: null, name: BotId.make("nour") });
  expect(container.querySelector("input")).toBeNull();
  expect(button("Celadon").disabled).toBe(true);
  expect(container.textContent).toContain("This device can read the question, not answer it.");
});
