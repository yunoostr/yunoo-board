import {
  BotId,
  type BotMessage,
  BotMessageId,
  EnvironmentId,
  type InboxApprovalItem,
  InboxItemId,
  type InboxQuestionItem,
  IsoDateTime,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it } from "vite-plus/test";

import { createBotRequestAtoms } from "./botRequestAtoms.ts";

const iso = Schema.decodeSync(IsoDateTime);
const at = (minute: number) => iso(`2027-01-04T09:${String(minute).padStart(2, "0")}:00.000Z`);
const environmentId = EnvironmentId.make("env");
const asker = ThreadId.make("asker");
const task = ThreadId.make("task");
const nour = BotId.make("nour");

const mail = (extra: Partial<BotMessage> = {}): BotMessage => ({
  id: BotMessageId.make("ask"),
  type: "question",
  fromBotId: BotId.make("lea"),
  fromThreadId: asker,
  toBotId: nour,
  toThreadId: task,
  subject: "The poster",
  body: "Which size?",
  links: {},
  inReplyTo: null,
  exchangeId: BotMessageId.make("ask"),
  createdAt: at(10),
  status: "delivered",
  ...extra,
});

const base = (id: string, minute: number) => ({
  id: InboxItemId.make(id),
  threadId: task,
  botId: nour,
  projectId: ProjectId.make("project"),
  title: "The poster",
  summary: "",
  createdAt: at(minute),
  readAt: null,
  doneAt: null,
  requestId: RuntimeRequestId.make(id),
});
const question = (
  id: string,
  minute: number,
  extra: Partial<InboxQuestionItem> = {},
): InboxQuestionItem => ({
  ...base(id, minute),
  kind: "question",
  responseCapability: "live",
  questions: [],
  ...extra,
});
const approval = (id: string, minute: number): InboxApprovalItem => ({
  ...base(id, minute),
  kind: "approval",
  requestKind: "command",
  command: "lp poster.pdf",
  reason: null,
  worktreePath: null,
  runtimeMode: "approval-required",
  options: [],
  projectRules: null,
});

const asked = (
  messages: ReadonlyArray<BotMessage>,
  items: ReadonlyArray<InboxQuestionItem | InboxApprovalItem>,
  hidden: ReadonlyArray<InboxQuestionItem> = [],
) => {
  const atoms = createBotRequestAtoms({
    label: "test",
    mailAtom: () => Atom.make(messages),
    botsAtom: () => Atom.make(null),
    inboxAtom: () => Atom.make({ items, hidden, othersCount: 0 }),
    shellStatusAtom: () => Atom.make("live"),
    threadShellAtom: () => Atom.make(null),
  });
  const registry = AtomRegistry.make();
  return registry
    .get(atoms.botAsksAtom({ environmentId, threadId: asker }))
    .map(({ botId, item }) => `${botId}:${item.requestId}`);
};

it("lists what the bots a thread waits for ask the person, oldest first", () => {
  expect(asked([mail()], [approval("print", 13), question("glaze", 12)])).toEqual([
    "nour:glaze",
    "nour:print",
  ]);
  // One that the inbox does not list still waits.
  expect(asked([mail()], [], [question("glaze", 12)])).toEqual(["nour:glaze"]);
});

it("leaves out what a task asked before this thread wrote to it, or for another thread", () => {
  expect(asked([mail()], [question("before", 9)])).toEqual([]);
  expect(asked([mail()], [question("other", 12, { threadId: ThreadId.make("else") })])).toEqual([]);
  expect(asked([], [question("glaze", 12)])).toEqual([]);
});

it("keeps an answered question, and drops one that was only closed", () => {
  const closed = { doneAt: at(14) };
  expect(asked([mail()], [question("glaze", 12, { ...closed, outcome: "answered" })])).toEqual([
    "nour:glaze",
  ]);
  expect(asked([mail()], [question("glaze", 12, closed)])).toEqual([]);
  expect(asked([mail()], [{ ...approval("print", 12), ...closed }])).toEqual([]);
});

it("leaves out a question that no answer can reach any more", () => {
  expect(asked([mail()], [question("glaze", 12, { responseCapability: "not_resumable" })])).toEqual(
    [],
  );
});
