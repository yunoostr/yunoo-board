import { assert, it } from "@effect/vitest";
import {
  BotId,
  type InboxItem,
  InboxItemId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  BotMessageId,
} from "@yunoo/contracts";

import { inboxAsk, recommendedFirst } from "./inboxAsk.ts";

const base = {
  id: InboxItemId.make("item"),
  threadId: ThreadId.make("thread"),
  botId: null,
  projectId: ProjectId.make("project"),
  title: "Task",
  summary: "",
  createdAt: "2026-12-10T09:00:00.000Z",
  readAt: null,
  doneAt: null,
} as const;

const arthur = BotId.make("arthur");
const romane = BotId.make("romane");
const message = (fromBotId: BotId, toBotId: BotId, status: "sent" | "held") =>
  ({ fromBotId, toBotId, status }) as InboxItem extends { messages: ReadonlyArray<infer M> }
    ? M
    : never;

const question = (
  options: ReadonlyArray<string>,
  multiSelect?: boolean,
): Extract<InboxItem, { kind: "question" }> => ({
  ...base,
  kind: "question",
  requestId: RuntimeRequestId.make("request"),
  responseCapability: "live",
  questions: [
    {
      id: "db",
      header: "Database",
      question: "Which?",
      options: options.map((label) => ({ label, description: "d" })),
      ...(multiSelect === undefined ? {} : { multiSelect }),
    },
  ].map(recommendedFirst),
});

it("asks to answer a question, with the recommended option indexes after the sort", () => {
  assert.deepStrictEqual(inboxAsk(question(["A", "B"])), { type: "answer" });
  assert.deepStrictEqual(inboxAsk(question(["A", "B (Recommended)"])), {
    type: "answer",
    recommended: { db: [0] },
  });
  assert.deepStrictEqual(inboxAsk(question(["A (recommended)", "B", "C (Recommended)"], false)), {
    type: "answer",
    recommended: { db: [0] },
  });
  assert.deepStrictEqual(inboxAsk(question(["A (recommended)", "B", "C (Recommended)"], true)), {
    type: "answer",
    recommended: { db: [0, 1] },
  });
});

it("asks one thing per kind of decision and nothing for updates", () => {
  const plan = {
    ...base,
    kind: "issue-plan",
    issueId: "issue",
    identifier: "YUN-1",
    plan: "p",
  } as unknown as Extract<InboxItem, { kind: "issue-plan" }>;
  assert.deepStrictEqual(inboxAsk(plan), { type: "approve-plan", identifier: "YUN-1" });
  assert.deepStrictEqual(inboxAsk({ ...plan, failed: true }), {
    type: "retry-plan",
    identifier: "YUN-1",
  });
  assert.deepStrictEqual(
    inboxAsk({ ...base, kind: "approval" } as unknown as Extract<InboxItem, { kind: "approval" }>),
    { type: "approve" },
  );
  assert.deepStrictEqual(
    inboxAsk({
      ...base,
      kind: "pr-ready",
      pullRequest: { number: 7 },
    } as unknown as Extract<InboxItem, { kind: "pr-ready" }>),
    { type: "merge", number: 7 },
  );
  assert.strictEqual(
    inboxAsk({ ...base, kind: "task-done", result: "" } as Extract<
      InboxItem,
      { kind: "task-done" }
    >),
    undefined,
  );
  assert.strictEqual(
    inboxAsk({
      ...base,
      kind: "preview-ready",
      url: "http://x",
    } as Extract<InboxItem, { kind: "preview-ready" }>),
    undefined,
  );
});

it("lets continue from the latest held message of an exchange between bots", () => {
  const item = {
    ...base,
    kind: "between-bots",
    exchangeId: BotMessageId.make("m"),
    messages: [
      message(romane, arthur, "sent"),
      message(arthur, romane, "held"),
      message(romane, arthur, "sent"),
    ],
  } as unknown as Extract<InboxItem, { kind: "between-bots" }>;
  assert.deepStrictEqual(inboxAsk(item), {
    type: "let-continue",
    fromBotId: arthur,
    toBotId: romane,
  });
});
