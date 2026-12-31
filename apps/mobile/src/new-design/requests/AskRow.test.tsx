import { RegistryContext } from "@effect/atom-react";
import type { ConversationAsk } from "@yunoo/client-runtime/state/conversationAsks";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@yunoo/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => (
  <div>{props.children}</div>
));
vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: () => undefined },
  AppState: { addEventListener: () => undefined },
  View: Box,
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT };
});
vi.mock("../../features/threads/useOpenLinkedThread", () => ({
  useOpenLinkedThread: () => () => undefined,
}));
vi.mock("../../state/bot-directory", () => ({ useEnvironmentBots: () => [] }));
vi.mock("../../state/conversation-asks", () => ({ patchThreadAsks: () => undefined }));
vi.mock("../../state/remembered-bot-mail", () => ({ rememberAskPlace: () => undefined }));
vi.mock("./ApprovalCard", () => ({ ApprovalCard: () => null }));
vi.mock("./useApprovalWords", () => ({ useApprovalWords: () => ({}) }));
vi.mock("./LeftInQuestion", () => ({ LeftInQuestion: () => null }));
vi.mock("./QuestionLines", () => ({
  AnsweredAsk: (props: { readonly by: string }) => <p>Answered: {props.by}</p>,
  FoldedAsk: () => null,
  askTitle: () => "",
  lineInset: () => 0,
}));
vi.mock("./QuestionCard", () => ({
  QuestionCard: (props: { readonly onWritingChange: (writing: boolean) => void }) => (
    <input
      onFocus={() => props.onWritingChange(true)}
      onBlur={() => props.onWritingChange(false)}
    />
  ),
}));

import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import type { BotMailFeedView } from "../../features/threads/BotMailRows";
import { appAtomRegistry } from "../../state/atom-registry";
import { endAnswer, rememberSentAnswer } from "../../state/question-answers";
import { QuestionFeedRow, type ThreadAsksView } from "./AskRow";

const source = {
  environmentId: EnvironmentId.make("env"),
  threadId: ThreadId.make("task"),
  botId: null,
  requestId: RuntimeRequestId.make("glaze"),
  createdAt: "2026-12-31T09:00:00.000Z",
  waited: false,
};
const open: ConversationAsk = {
  ...source,
  kind: "question",
  question: {
    requestId: source.requestId,
    createdAt: source.createdAt,
    questions: [],
    dismissible: false,
    responseCapability: "live",
  },
};
const answered: ConversationAsk = {
  ...source,
  kind: "answered",
  questions: [],
  answers: null,
  attachments: null,
  answeredAt: source.createdAt,
  by: "person",
};

const onWritingChange = vi.fn<ThreadAsksView["onWritingChange"]>();
const view: ThreadAsksView = {
  asks: [],
  openId: source.requestId,
  writingRowId: null,
  width: 390,
  offline: false,
  machine: null,
  headRef: null,
  onWritingChange,
  onFieldLayout: () => undefined,
};
const feed: BotMailFeedView = {
  environmentId: source.environmentId,
  threadRef: { environmentId: source.environmentId, threadId: source.threadId },
  botId: null,
  newDesign: true,
  contentWidth: 360,
  iconColor: "gray",
  formatTime: () => "09:00",
  expanded: {},
  onToggle: () => undefined,
  onSeeQuestion: () => undefined,
  inPlace: null,
  onFold: () => undefined,
  renderBody: () => null,
};

const KEY = userInputDraftKey(source.environmentId, source.threadId, source.requestId);
let container: HTMLDivElement;
let root: Root;
const show = (ask: ConversationAsk) =>
  act(async () =>
    root.render(
      <RegistryContext value={appAtomRegistry}>
        <QuestionFeedRow
          row={{
            type: "question",
            id: "question:glaze",
            createdAt: source.createdAt,
            historyEndOrdinal: undefined,
            ask,
            open: true,
          }}
          view={view}
          feed={feed}
          workspaceRoot={null}
          onFold={() => undefined}
        />
      </RegistryContext>,
    ),
  );

beforeEach(() => {
  onWritingChange.mockClear();
  endAnswer(KEY, null);
  rememberSentAnswer(KEY, null);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("says nothing of the keyboard when it closes or leaves without having it", async () => {
  await show(open);
  await show(answered);
  expect(container.textContent).toBe("Answered: elsewhere");
  await act(async () => root.render(null));
  expect(onWritingChange).not.toHaveBeenCalled();
});

it("gives the keyboard back once, when its question closes or its row leaves", async () => {
  const where = { id: source.requestId, rowId: "question:glaze" };
  await show(open);
  await act(async () => container.querySelector("input")!.focus());
  expect(onWritingChange).toHaveBeenLastCalledWith(where, true);
  await show(answered);
  expect(onWritingChange).toHaveBeenLastCalledWith(where, false);
  await act(async () => root.render(null));
  expect(onWritingChange.mock.calls.filter(([, writing]) => !writing)).toHaveLength(1);
});

it("says that the person answered as soon as the answer kept is the one that left from here", async () => {
  await show(open);
  rememberSentAnswer(KEY, { color: ["Ash", "Celadon"], size: "A3" });
  endAnswer(KEY, { status: "failed", message: "We could not confirm it" });
  await show({ ...answered, answers: { size: "A3", color: ["Ash", "Celadon"] } });
  expect(container.textContent).toBe("Answered: person");
});

it.each([
  ["another one", { color: ["Ash"], size: "A3" }],
  ["one with more in it", { color: ["Ash", "Celadon"], size: "A3", note: "Today" }],
  ["one it cannot read", null],
])("says that %s came from elsewhere", async (_, answers) => {
  await show(open);
  rememberSentAnswer(KEY, { color: ["Ash", "Celadon"], size: "A3" });
  endAnswer(KEY, { status: "failed", message: "We could not confirm it" });
  await show({ ...answered, answers });
  expect(container.textContent).toBe("Answered: elsewhere");
});
