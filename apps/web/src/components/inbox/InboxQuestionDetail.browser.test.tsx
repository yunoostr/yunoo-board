import {
  CommandId,
  InboxQuestionItem,
  OrchestrationV2DispatchCommandError,
  QUESTION_ALREADY_ANSWERED_MESSAGE,
  type EnvironmentId,
} from "@yunoo/contracts";
import { Cause, Schema } from "effect";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

const respond = vi.hoisted(() => vi.fn());
vi.mock(import("~/state/use-orchestration-command"), async (original) => ({
  ...(await original()),
  useOrchestrationCommand: () => respond,
}));

import { withClosedQuestionText } from "@yunoo/client-runtime/errors";
import { toastManager } from "../ui/toast";
import { InboxQuestionDetail } from "./InboxQuestionDetail";

const item = Schema.decodeSync(InboxQuestionItem)({
  id: "i1",
  threadId: "t1",
  botId: null,
  projectId: "p1",
  title: "Cache",
  summary: "",
  createdAt: "2026-01-01T10:00:00.000Z",
  readAt: null,
  doneAt: null,
  kind: "question",
  requestId: "r1",
  ask: { type: "answer", recommended: { q1: [0], q2: [1] } },
  questions: [
    {
      id: "q1",
      header: "Cache",
      question: "Where to cache?",
      options: [
        { label: "In memory", description: "Fast" },
        { label: "In SQLite", description: "Durable" },
      ],
    },
    {
      id: "q2",
      header: "Eviction",
      question: "How to evict?",
      options: [
        { label: "FIFO", description: "Simple" },
        { label: "LRU", description: "Smart" },
      ],
    },
  ],
});

const renderQuestion = () =>
  render(
    <InboxQuestionDetail
      item={item}
      environmentId={"env" as EnvironmentId}
      answered={false}
      primaryLabel="In memory"
      replyPlaceholder="Your reply"
      onSent={() => undefined}
    />,
  );
const sentAnswers = () => respond.mock.calls.at(-1)?.[0].input.answers;

it("sends the recommended option of each question when nothing is picked", async () => {
  respond.mockReset().mockResolvedValue({ _tag: "Success" });
  await using screen = await renderQuestion();
  await userEvent.click(screen.getByRole("button", { name: "In memory" }).last());
  expect(sentAnswers()).toEqual({ q1: "In memory", q2: "LRU" });
});

it("turns the main button into Send answer once an option is picked, and sends the picks", async () => {
  respond.mockReset().mockResolvedValue({ _tag: "Success" });
  await using screen = await renderQuestion();
  await userEvent.click(screen.getByRole("button", { name: /^In SQLite/ }));
  const send = screen.getByRole("button", { name: "Send answer" });
  await expect.element(send).toBeVisible();
  await userEvent.click(send);
  // The pick for the first question, the recommended option for the untouched second.
  expect(sentAnswers()).toEqual({ q1: "In SQLite", q2: "LRU" });
});

it("says plainly that another window answered first, without calling it a failure", async () => {
  const refused = withClosedQuestionText(
    new OrchestrationV2DispatchCommandError({
      commandId: CommandId.make("respond"),
      commandType: "runtime-request.respond",
      message: QUESTION_ALREADY_ANSWERED_MESSAGE,
    }),
  );
  respond.mockReset().mockResolvedValue({ _tag: "Failure", cause: Cause.fail(refused) });
  const toast = vi.spyOn(toastManager, "add");
  await using screen = await renderQuestion();
  await userEvent.click(screen.getByRole("button", { name: "In memory" }).last());
  await vi.waitFor(() =>
    expect(toast.mock.calls).toEqual([
      [{ type: "info", title: QUESTION_ALREADY_ANSWERED_MESSAGE }],
    ]),
  );
  toast.mockRestore();
});

it("asks each question in large type and hides a header that is only a label", async () => {
  await using screen = await renderQuestion();
  const headings = screen.getByRole("heading", { level: 2 });
  expect(headings.elements().map((heading) => heading.textContent)).toEqual([
    "Where to cache?",
    "How to evict?",
  ]);
  expect(screen.getByText("Cache", { exact: true }).elements()).toEqual([]);
});

const decodeQuestionItem = Schema.decodeSync(InboxQuestionItem);

const CONTEXT =
  "COU-875 is merged (PR #367). The coordinator thread is gone, and no Firefox ticket is running.";

it("shows the context every question repeats once, above the questions the agent put in header", async () => {
  await using screen = await render(
    <InboxQuestionDetail
      item={decodeQuestionItem({
        ...item,
        ask: { type: "answer" },
        questions: [
          {
            id: "q1",
            header: "Do I start the remaining tickets?",
            question: CONTEXT,
            options: [{ label: "Yes, both", description: "Yes, both" }],
          },
          {
            id: "q2",
            header: "Final report to Hugo",
            question: CONTEXT,
            options: [{ label: "No report", description: "No report" }],
          },
        ],
      })}
      environmentId={"env" as EnvironmentId}
      answered={false}
      primaryLabel={null}
      replyPlaceholder="Your reply"
      onSent={() => undefined}
    />,
  );
  expect(
    screen
      .getByRole("heading", { level: 2 })
      .elements()
      .map((heading) => heading.textContent),
  ).toEqual(["Do I start the remaining tickets?", "Final report to Hugo"]);
  expect(screen.getByText(CONTEXT).elements()).toHaveLength(1);
  const context = screen.getByText(CONTEXT).element();
  const firstHeading = screen.getByRole("heading", { level: 2 }).first().element();
  expect(context.compareDocumentPosition(firstHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});

const START = `${CONTEXT} Do I start the remaining tickets?`;
const REPORT = `${CONTEXT} Do I send the final report to Hugo?`;

it("shows the bot's message and the lead its questions share once, in Markdown, above the questions", async () => {
  await using screen = await render(
    <InboxQuestionDetail
      item={decodeQuestionItem({
        ...item,
        summary: "Here is where we stand:\n\n- **COU-876** has no thread",
        ask: { type: "answer" },
        // As ClaudeAdapterV2 maps AskUserQuestion: each question's text is its id.
        questions: [
          {
            id: START,
            header: "Tickets",
            question: START,
            options: [{ label: "Yes, both", description: "Yes, both" }],
          },
          {
            id: REPORT,
            header: "Report",
            question: REPORT,
            options: [{ label: "No report", description: "No report" }],
          },
        ],
      })}
      environmentId={"env" as EnvironmentId}
      answered={false}
      primaryLabel={null}
      replyPlaceholder="Your reply"
      onSent={() => undefined}
    />,
  );
  expect(
    screen
      .getByRole("heading", { level: 2 })
      .elements()
      .map((heading) => heading.textContent),
  ).toEqual(["Do I start the remaining tickets?", "Do I send the final report to Hugo?"]);
  expect(screen.getByText(CONTEXT).elements()).toHaveLength(1);
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("COU-876 has no thread");
  expect(screen.container.textContent).not.toContain("**");
  const message = screen.getByText("Here is where we stand:").element();
  const firstHeading = screen.getByRole("heading", { level: 2 }).first().element();
  expect(message.compareDocumentPosition(firstHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});
