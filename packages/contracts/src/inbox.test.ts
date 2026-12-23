import { assert, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  InboxBetweenBotsItem,
  InboxEvent,
  InboxItem,
  InboxItemId,
  InboxList,
  InboxPullRequestReadyItem,
  InboxQuestionItem,
} from "./inbox.ts";

const decodeItem = Schema.decodeSync(InboxItem);
const encodeItem = Schema.encodeSync(InboxItem);
const decodeList = Schema.decodeSync(InboxList);
const decodeUnknownList = Schema.decodeUnknownSync(InboxList);
const decodeItemJson = Schema.decodeSync(Schema.fromJsonString(InboxItem));
const decodeListJson = Schema.decodeSync(Schema.fromJsonString(InboxList));
const decodeEvent = Schema.decodeSync(InboxEvent);
const encodeEvent = Schema.encodeSync(InboxEvent);
const decodeUnknownEvent = Schema.decodeUnknownSync(InboxEvent);

const base = {
  id: "item-1",
  threadId: "thread-1",
  botId: "bot-1",
  projectId: "project-1",
  title: "Fix the login page",
  summary: "",
  createdAt: "2026-12-18T09:00:00.000Z",
  readAt: null,
  doneAt: null,
};

const pullRequestReady: typeof InboxPullRequestReadyItem.Encoded = {
  ...base,
  kind: "pr-ready",
  pullRequest: {
    url: "https://github.com/acme/app/pull/362",
    host: "github.com",
    repository: "acme/app",
    number: 362,
    title: "Fix the login page",
    headBranch: "fix-login",
    baseBranch: "main",
    reviewDecision: null,
    additions: 10,
    deletions: 2,
    changedFiles: 1,
  },
};

it("decodes and encodes an item stored before tickets and asks unchanged", () => {
  assert.deepStrictEqual(encodeItem(decodeItem(pullRequestReady)), pullRequestReady);
});

it("round-trips an item with its ticket, its ask and the pull request's head commit", () => {
  const item: typeof InboxPullRequestReadyItem.Encoded = {
    ...pullRequestReady,
    ticket: {
      source: "issue",
      key: "linear\u0000linear.app\u0000acme\u0000YB-12",
      label: "YB-12",
      title: "Login page breaks on Safari",
      url: "https://linear.app/acme/issue/YB-12",
    },
    ask: { type: "merge", number: 362 },
    pullRequest: { ...pullRequestReady.pullRequest, headSha: "0123abcd" },
  };
  assert.deepStrictEqual(encodeItem(decodeItem(item)), item);

  const betweenBots: typeof InboxBetweenBotsItem.Encoded = {
    ...base,
    kind: "between-bots",
    exchangeId: "message-1",
    messages: [],
    ticket: { source: "thread", key: "thread-1", label: null, title: "Review", url: null },
    ask: { type: "let-continue", fromBotId: "bot-1", toBotId: "bot-2" },
  };
  assert.deepStrictEqual(encodeItem(decodeItem(betweenBots)), betweenBots);
});

it("reads a list without othersCount as zero others and without hidden as none hidden", () => {
  const list = decodeList({ items: [], badgeCount: 0 });
  assert.strictEqual(list.othersCount, 0);
  assert.deepStrictEqual(list.hidden, []);
});

it("drops hidden requests that do not decode, not the list", () => {
  const list = decodeUnknownList({
    items: [],
    badgeCount: 0,
    hidden: [{ kind: "from-the-future" }],
  });
  assert.deepStrictEqual(list.hidden, []);
});

it("round-trips an answer ask with and without its recommended options", () => {
  const question: typeof InboxQuestionItem.Encoded = {
    ...base,
    kind: "question",
    requestId: "request-1",
    responseCapability: "live",
    questions: [],
    ask: { type: "answer" },
  };
  const decoded = decodeItem(question);
  assert.deepStrictEqual(encodeItem(decoded), question);
  assert.deepStrictEqual(decoded.ask, { type: "answer" });

  const recommended: typeof InboxQuestionItem.Encoded = {
    ...question,
    ask: { type: "answer", recommended: { scope: [0] } },
  };
  assert.deepStrictEqual(encodeItem(decodeItem(recommended)), recommended);
});

it("round-trips the event that only changes the others count", () => {
  const event: typeof InboxEvent.Encoded = { type: "others", othersCount: 3 };
  assert.deepStrictEqual(encodeEvent(decodeEvent(event)), event);
  assert.throws(() => decodeEvent({ type: "others", othersCount: -1 }));
});

it("drops an ask of an unknown type and keeps the item and the list", () => {
  // As JSON text: a type this build does not know cannot be written as a typed value.
  const future = { ...base, kind: "preview-ready", url: "http://x", ask: { type: "future" } };
  const item = decodeItemJson(JSON.stringify(future));
  assert.strictEqual(item.kind, "preview-ready");
  assert.strictEqual("ask" in item, false);
  const list = decodeListJson(
    JSON.stringify({ items: [future, { ...future, id: "other" }], badgeCount: 0 }),
  );
  assert.strictEqual(list.items.length, 2);
});

it("leaves out an item of a kind it does not know, in a list and in an event", () => {
  const unknown = { ...base, kind: "automation-approval", deadline: null };
  const known = { ...base, id: "item-2", kind: "task-done", result: "Done" };
  const list = decodeUnknownList({ items: [unknown, known], badgeCount: 0, hidden: [unknown] });
  assert.deepStrictEqual(
    list.items.map((item) => item.id),
    ["item-2"],
  );
  assert.deepStrictEqual(list.hidden, []);
  const event = decodeUnknownEvent({ type: "upserted", item: unknown });
  assert.deepStrictEqual(event, { type: "removed", id: InboxItemId.make("item-1") });
  assert.deepStrictEqual(encodeEvent({ type: "removed", id: InboxItemId.make("item-1") }), {
    type: "removed",
    id: "item-1",
  });
  assert.throws(() => decodeUnknownEvent({ type: "upserted", item: { ...known, result: 3 } }));
});
