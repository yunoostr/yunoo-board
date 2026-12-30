import {
  EnvironmentId,
  MessageId,
  ThreadId,
  type MessageReaction,
  type MessageReactionKind,
} from "@yunoo/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import * as Cause from "effect/Cause";
import { describe, expect, it } from "vite-plus/test";

import { createMessageReactionAtoms, threadTakesReactions } from "./messageReactions.ts";

const ref = {
  environmentId: EnvironmentId.make("environment-1"),
  threadId: ThreadId.make("thread-1"),
};
const messageId = MessageId.make("message-1");
const reaction = (
  kind: MessageReactionKind,
  author: MessageReaction["author"] = { type: "user" },
): MessageReaction => ({ kind, author, reactedAt: "2026-12-29T10:00:00.000Z" });

function setup() {
  const registry = AtomRegistry.make();
  const server = Atom.make<ReadonlyMap<MessageId, ReadonlyArray<MessageReaction>>>(new Map()).pipe(
    Atom.keepAlive,
  );
  const sent: Array<{
    readonly reacted: boolean;
    readonly answer: (accepted: boolean) => void;
  }> = [];
  const { shownAtom, set } = createMessageReactionAtoms<Error>({
    messageReactionsAtom: () => server,
    send: (_registry, { input }) =>
      new Promise((resolve) => {
        sent.push({
          reacted: input.reacted,
          answer: (accepted) =>
            resolve(
              accepted
                ? AsyncResult.success(null)
                : AsyncResult.failure(Cause.fail(new Error("refused"))),
            ),
        });
      }),
  });
  const shown = shownAtom({ ...ref, messageId });
  registry.mount(shown);
  return {
    sent,
    receive: (...reactions: ReadonlyArray<MessageReaction>) =>
      registry.set(server, new Map([[messageId, reactions]])),
    pick: (kind: MessageReactionKind, reacted: boolean) =>
      set(registry, ref, messageId, kind, reacted),
    own: () => [...registry.get(shown).own],
    shown: () => [...registry.get(shown).shown],
  };
}

describe("message reactions", () => {
  it("shows a pick at once and keeps it when the server's list catches up", async () => {
    const { sent, receive, pick, own } = setup();
    const done = pick("heart", true);
    expect(own()).toEqual(["heart"]);

    sent[0]!.answer(true);
    receive(reaction("heart"));
    await done;
    expect(own()).toEqual(["heart"]);
  });

  it("follows the last of two fast taps, whatever order the answers come in", async () => {
    const { sent, receive, pick, own } = setup();
    const added = pick("heart", true);
    const removed = pick("heart", false);
    expect(sent.map(({ reacted }) => reacted)).toEqual([true, false]);
    expect(own()).toEqual([]);

    sent[1]!.answer(true);
    await removed;
    receive(reaction("heart"));
    receive();
    sent[0]!.answer(false);
    await added;
    expect(own()).toEqual([]);
  });

  it("takes a refused pick back", async () => {
    const { sent, receive, pick, own } = setup();
    receive(reaction("party"));
    const done = pick("party", false);
    expect(own()).toEqual([]);
    sent[0]!.answer(false);
    await done;
    expect(own()).toEqual(["party"]);
  });

  it("shows a bot's reaction without counting it as yours", () => {
    const { receive, own, shown } = setup();
    receive(reaction("laugh", { type: "bot", botId: "bot-1" as never }));
    expect(shown()).toEqual(["laugh"]);
    expect(own()).toEqual([]);
  });
});

describe("threadTakesReactions", () => {
  const thread = {
    canOperateThread: true,
    supported: true,
    isProviderSubagent: false,
    handoffState: undefined,
  };
  it("refuses a read-only device, an older server, a subagent and a thread on its way out", () => {
    expect(threadTakesReactions(thread)).toBe(true);
    expect(threadTakesReactions({ ...thread, canOperateThread: false })).toBe(false);
    expect(threadTakesReactions({ ...thread, supported: undefined })).toBe(false);
    expect(threadTakesReactions({ ...thread, isProviderSubagent: true })).toBe(false);
    expect(threadTakesReactions({ ...thread, handoffState: "departed" })).toBe(false);
  });
});
