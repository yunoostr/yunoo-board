import {
  BOT_TASK_ENDED_WITHOUT_REPLY,
  type BotMessage,
  BotId,
  BotMessageId,
  botMailEndReplyId,
  IsoDateTime,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  botRequestsFrom,
  botTaskState,
  isStillWaiting,
  requestsInWait,
  sameThreadBotMail,
  threadBotMail,
  type BotTaskState,
} from "./botRequests.ts";

const decodeIso = Schema.decodeSync(IsoDateTime);
const at = (minute: number) => `2026-12-29T09:${String(minute).padStart(2, "0")}:00.000Z`;
const asker = ThreadId.make("asker");

const ask = (id: string, minute: number, extra: Partial<BotMessage> = {}): BotMessage => ({
  id: BotMessageId.make(id),
  type: "question",
  fromBotId: BotId.make("nanami"),
  fromThreadId: asker,
  toBotId: BotId.make("felix"),
  toThreadId: ThreadId.make(`task-${id}`),
  subject: "The poster",
  body: "Which size?",
  links: {},
  inReplyTo: null,
  exchangeId: BotMessageId.make(id),
  createdAt: decodeIso(at(minute)),
  status: "delivered",
  ...extra,
});

const answer = (to: string, minute: number, extra: Partial<BotMessage> = {}): BotMessage =>
  ask(`${to}-answer`, minute, {
    type: "reply",
    fromBotId: BotId.make("felix"),
    fromThreadId: ThreadId.make(`task-${to}`),
    toBotId: BotId.make("nanami"),
    toThreadId: asker,
    body: "A3.",
    inReplyTo: BotMessageId.make(to),
    ...extra,
  });

const endNotice = (to: string, minute: number) =>
  answer(to, minute, {
    id: BotMessageId.make(botMailEndReplyId(BotMessageId.make(to))),
    body: BOT_TASK_ENDED_WITHOUT_REPLY.failed,
  });

const outcomes = (messages: ReadonlyArray<BotMessage>) =>
  botRequestsFrom(messages, asker).map((request) => `${request.message.id}:${request.outcome}`);

describe("botRequestsFrom", () => {
  it("waits until a reply arrives", () => {
    expect(outcomes([ask("a", 0)])).toEqual(["a:waiting"]);
    expect(outcomes([ask("a", 0), answer("a", 1)])).toEqual(["a:answered"]);
  });

  it("still waits when the bot asks back, or while the reply is on its way or was refused", () => {
    expect(outcomes([ask("a", 0), answer("a", 1, { type: "question" })])).toEqual(["a:waiting"]);
    expect(outcomes([ask("a", 0), answer("a", 1, { status: "sent" })])).toEqual(["a:waiting"]);
    expect(outcomes([ask("a", 0), answer("a", 1, { status: "dropped" })])).toEqual(["a:waiting"]);
  });

  it("does not call the server's notice an answer, until the bot answers after all", () => {
    const messages = [ask("a", 0, { status: "answered" }), endNotice("a", 1)];
    expect(outcomes(messages)).toEqual(["a:unanswered"]);
    expect(outcomes([...messages, answer("a", 2)])).toEqual(["a:answered"]);
  });

  it("takes a last message that quotes the notice in another reply for an answer", () => {
    const quoted = answer("a", 1, { body: BOT_TASK_ENDED_WITHOUT_REPLY.failed });
    expect(outcomes([ask("a", 0), quoted])).toEqual(["a:answered"]);
  });

  it("leaves out what was not asked: undelivered mail, replies, and other threads'", () => {
    const messages = [
      ask("sent", 0, { status: "sent" }),
      ask("held", 0, { status: "held" }),
      ask("dropped", 0, { status: "dropped" }),
      ask("reply", 0, { type: "reply" }),
      ask("other", 0, { fromThreadId: ThreadId.make("other") }),
    ];
    expect(outcomes(messages)).toEqual([]);
  });
});

describe("threadBotMail", () => {
  it("knows a request from its reply once the request left the mail", () => {
    const mail = threadBotMail([answer("a", 1)], asker);
    expect([...mail.requestIds]).toEqual(["a"]);
    expect([...mail.requestByReply]).toEqual([["a-answer", "a"]]);
    // It is older than those still there.
    const both = threadBotMail([answer("a", 1), ask("b", 2)], asker);
    expect([...both.requestIds]).toEqual(["a", "b"]);
  });

  it("keeps a second reply as a message of its own", () => {
    const second = answer("a", 5, { id: BotMessageId.make("later") });
    const mail = threadBotMail([ask("a", 0), answer("a", 1), second], asker);
    expect(mail.requestByReply.has("later")).toBe(false);
  });

  it("shows a real answer from the request, and leaves the earlier notice its own message", () => {
    const hidden = (...replies: ReadonlyArray<BotMessage>) => [
      ...threadBotMail([ask("a", 0), ...replies], asker).requestByReply.keys(),
    ];
    const notice = endNotice("a", 1);
    expect(hidden(notice)).toEqual([notice.id]);
    expect(hidden(notice, answer("a", 5))).toEqual(["a-answer"]);
    // On its way, the answer never shows as a message, and the notice stays on the line.
    expect(hidden(notice, answer("a", 5, { status: "sent" }))).toEqual([notice.id, "a-answer"]);
    expect(hidden(notice, answer("a", 5, { status: "dropped" }))).toEqual([notice.id]);
  });

  it("keeps a question from another bot open until this thread answers it", () => {
    const felix = ThreadId.make("task-a");
    const open = (...messages: ReadonlyArray<BotMessage>) => [
      ...threadBotMail(messages, felix).openQuestions,
    ];
    const question = ask("a", 0);
    expect(open(question, ask("b", 0), ask("a", 1, { type: "handoff" }))).toEqual(["a"]);
    expect(open(question, answer("a", 1))).toEqual([]);
    expect(threadBotMail([question, answer("a", 1)], felix).wasAsked).toBe(true);
    expect(threadBotMail([question], asker).wasAsked).toBe(false);
    // The server may drop the reply from the mail before the question.
    expect(open(ask("a", 0, { status: "answered" }))).toEqual([]);
    expect(
      sameThreadBotMail(
        threadBotMail([question], felix),
        threadBotMail([ask("a", 0, { status: "answered" })], felix),
      ),
    ).toBe(false);
  });

  it("knows the answers the owner gave in this thread's place", () => {
    const felix = ThreadId.make("task-a");
    const mine = threadBotMail([ask("a", 0), answer("a", 1, { fromOwner: true })], felix);
    expect([...mine.answersInPlace]).toEqual([["a-answer", "a"]]);
    const own = threadBotMail([ask("a", 0), answer("a", 1)], felix);
    expect(own.answersInPlace.size).toBe(0);
    expect(sameThreadBotMail(mine, own)).toBe(false);
  });

  it("knows a reply on its way, and changes only with the thread's own mail", () => {
    const before = threadBotMail([ask("a", 0)], asker);
    const other = ask("b", 0, { fromThreadId: ThreadId.make("other") });
    expect(sameThreadBotMail(before, threadBotMail([ask("a", 0), other], asker))).toBe(true);
    const arriving = threadBotMail([ask("a", 0), answer("a", 1, { status: "sent" })], asker);
    expect(arriving.requestByReply.get("a-answer")).toBe("a");
    expect(sameThreadBotMail(before, arriving)).toBe(false);
  });
});

type Task = NonNullable<Parameters<typeof botTaskState>[1]>;
const task = (extra: Partial<Task> = {}): Task => ({
  archivedAt: null,
  deletedAt: null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  latestRun: null,
  runtime: null,
  ...extra,
});
const run = (status: "running" | "failed", completedAt: string | null): Task["latestRun"] => ({
  runId: RunId.make("run"),
  status,
  requestedAt: at(0),
  startedAt: at(0),
  completedAt,
  assistantMessageId: null,
});
const runtime = (status: NonNullable<Task["runtime"]>["status"]): Task["runtime"] => ({
  status,
  activeRunId: null,
  providerInstanceId: ProviderInstanceId.make("codex"),
  providerName: null,
  lastError: null,
  updatedAt: at(0),
});

describe("botTaskState", () => {
  const now = Date.parse(at(30));
  const state = (shell: Task | null, live = true, time = now) =>
    botTaskState(ask("a", 0), shell, live, time);

  it("tells work, a queue and a need for the person apart", () => {
    expect(state(task())).toEqual({ kind: "queued" });
    expect(state(task({ runtime: runtime("queued") }))).toEqual({ kind: "queued" });
    expect(state(task({ runtime: runtime("running") }))).toEqual({ kind: "working" });
    expect(state(task({ runtime: runtime("running"), hasPendingApprovals: true }))).toEqual({
      kind: "approval",
    });
    expect(state(task({ runtime: runtime("running"), hasPendingUserInput: true }))).toEqual({
      kind: "input",
    });
  });

  it("gives the reply a moment to follow the end of the task", () => {
    const ended = task({ latestRun: run("failed", at(30)), runtime: runtime("failed") });
    expect(state(ended)).toEqual({ kind: "ending", until: now + 20_000 });
    expect(state(ended, true, now + 20_000)).toEqual({ kind: "stopped", at: at(30) });
  });

  it("says a deleted or archived task is closed", () => {
    expect(state(null)).toEqual({ kind: "closed", at: at(0) });
    expect(state(task({ archivedAt: at(12) }))).toEqual({ kind: "closed", at: at(12) });
    expect(state(task({ deletedAt: at(12) }))).toEqual({ kind: "closed", at: at(12) });
  });

  it("does not take a task that has yet to reach the client for a closed one", () => {
    expect(state(null, true, Date.parse(at(0)) + 1_000).kind).toBe("ending");
  });

  it("ends nothing while the threads may be out of date", () => {
    expect(state(null, false)).toEqual({ kind: "working" });
    expect(state(task({ archivedAt: at(12) }), false)).toEqual({ kind: "working" });
    expect(state(task({ latestRun: run("failed", at(1)) }), false)).toEqual({ kind: "working" });
  });
});

describe("requestsInWait", () => {
  const inWait = (
    messages: ReadonlyArray<BotMessage>,
    tasks: Readonly<Record<string, BotTaskState>> = {},
  ) =>
    requestsInWait(
      botRequestsFrom(messages, asker).map((request) => ({
        ...request,
        task: request.reply ? null : (tasks[request.message.id] ?? { kind: "working" }),
      })),
    ).map((request) => `${request.message.id}:${isStillWaiting(request) ? "waiting" : "over"}`);

  it("keeps the answers of the wait under way, then nothing once all came", () => {
    const asked = [ask("a", 0), ask("b", 1), ask("c", 2)];
    expect(inWait([...asked, answer("b", 5)])).toEqual(["a:waiting", "b:over", "c:waiting"]);
    expect(inWait([...asked, answer("a", 4), answer("b", 5), answer("c", 6)])).toEqual([]);
  });

  it("leaves an earlier wait's answers out of a new one", () => {
    expect(inWait([ask("a", 0), answer("a", 3), ask("b", 5)])).toEqual(["b:waiting"]);
  });

  it("keeps what is still open from an earlier wait", () => {
    expect(inWait([ask("a", 0), ask("b", 1), answer("a", 3), ask("c", 5)])).toEqual([
      "a:over",
      "b:waiting",
      "c:waiting",
    ]);
  });

  it("does not wait for a task that stopped or was closed", () => {
    expect(inWait([ask("a", 0)], { a: { kind: "closed", at: at(0) } })).toEqual([]);
    expect(inWait([ask("a", 0)], { a: { kind: "stopped", at: at(2) } })).toEqual([]);
    expect(inWait([ask("a", 0), ask("b", 1)], { a: { kind: "stopped", at: at(2) } })).toEqual([
      "a:over",
      "b:waiting",
    ]);
    expect(inWait([ask("a", 0), ask("b", 5)], { a: { kind: "stopped", at: at(2) } })).toEqual([
      "b:waiting",
    ]);
  });
});

describe("a request the person went on without", () => {
  const tracked = (messages: ReadonlyArray<BotMessage>) =>
    botRequestsFrom(messages, asker).map((request) => ({
      ...request,
      task: request.outcome === "waiting" ? { kind: "working" as const } : null,
    }));
  const given = ask("a", 0, { continuedWithout: true });

  it("is waited for no more, and leaves the others in the same wait", () => {
    const requests = tracked([given, ask("b", 1), ask("c", 2), answer("b", 3)]);
    expect(requests.map(isStillWaiting)).toEqual([false, false, true]);
    expect(requestsInWait(requests).map(({ message }) => message.id)).toEqual(["b", "c"]);
    expect(requestsInWait(tracked([given]))).toEqual([]);
  });

  it("counts as answered once its late reply came", () => {
    expect(outcomes([given, answer("a", 9)])).toEqual(["a:answered"]);
    const requests = tracked([given, ask("b", 1), answer("a", 9)]);
    expect(requestsInWait(requests).map(({ message }) => message.id)).toEqual(["a", "b"]);
  });
});
