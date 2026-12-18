import { InboxQuestionItem, type EnvironmentId } from "@yunoo/contracts";
import { Schema } from "effect";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

const respond = vi.hoisted(() => vi.fn());
vi.mock(import("~/state/use-orchestration-command"), async (original) => ({
  ...(await original()),
  useOrchestrationCommand: () => respond,
}));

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
