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
import { render } from "../../../../test/render";

const respond = vi.hoisted(() => vi.fn());
vi.mock(import("~/state/use-orchestration-command"), async (original) => ({
  ...(await original()),
  useOrchestrationCommand: () => respond,
}));

import { withClosedQuestionText } from "@yunoo/client-runtime/errors";
import { toastManager } from "../../ui/toast";
import { QuestionRequest } from "./QuestionRequest";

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
    <QuestionRequest
      item={item}
      environmentId={"env" as EnvironmentId}
      botName={null}
      fieldRef={null}
      onSent={() => undefined}
    />,
  );
/** Past the moment a request takes no answer, so a press meant for the last one is not taken. */
const clock = { now: 1_000 };
vi.spyOn(performance, "now").mockImplementation(() => clock.now);
const settle = () => void (clock.now += 550);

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
  settle();
  await userEvent.click(screen.getByRole("button", { name: /In memory/ }));
  await expect.element(screen.getByText("Question 2 of 2")).toBeVisible();
  settle();
  await userEvent.click(screen.getByRole("button", { name: /LRU/ }));
  await vi.waitFor(() =>
    expect(toast.mock.calls).toEqual([
      [{ type: "info", title: QUESTION_ALREADY_ANSWERED_MESSAGE }],
    ]),
  );
  toast.mockRestore();
});

const decodeQuestionItem = Schema.decodeSync(InboxQuestionItem);

const CONTEXT =
  "COU-875 is merged (PR #367). The coordinator thread is gone, and no Firefox ticket is running.";

it("shows once the context every question repeats, under the question the agent put in header", async () => {
  await using screen = await render(
    <QuestionRequest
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
      botName={null}
      fieldRef={null}
      onSent={() => undefined}
    />,
  );
  await expect
    .element(screen.getByRole("heading", { level: 2 }))
    .toHaveTextContent("Do I start the remaining tickets?");
  expect(screen.getByText(CONTEXT).elements()).toHaveLength(1);
});

const START = `${CONTEXT} Do I start the remaining tickets?`;
const REPORT = `${CONTEXT} Do I send the final report to Hugo?`;

it("shows the bot's message and the lead its questions share, in Markdown, with the question", async () => {
  await using screen = await render(
    <QuestionRequest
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
      botName={null}
      fieldRef={null}
      onSent={() => undefined}
    />,
  );
  await expect
    .element(screen.getByRole("heading", { level: 2 }))
    .toHaveTextContent("Do I start the remaining tickets?");
  expect(screen.getByText(CONTEXT).elements()).toHaveLength(1);
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("COU-876 has no thread");
  expect(screen.container.textContent).not.toContain("**");
});
