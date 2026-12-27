import { type BotMessage, BotId, BotMessageId, IsoDateTime, ThreadId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { applyBotMailEvent, unansweredMessagesFrom } from "./botMail.ts";

const decodeIso = Schema.decodeSync(IsoDateTime);

const message = (
  id: string,
  type: BotMessage["type"],
  fromThread: string,
  inReplyTo: string | null,
  createdAt: string,
): BotMessage => ({
  id: BotMessageId.make(id),
  type,
  fromBotId: BotId.make("arthur"),
  fromThreadId: ThreadId.make(fromThread),
  toBotId: BotId.make("camille"),
  toThreadId: null,
  subject: "Review PR #12",
  body: "",
  links: {},
  inReplyTo: inReplyTo === null ? null : BotMessageId.make(inReplyTo),
  exchangeId: BotMessageId.make("m1"),
  createdAt: decodeIso(createdAt),
  status: "sent",
});

describe("bot mail", () => {
  const handoff = message("m1", "handoff", "t1", null, "2026-12-11T09:00:00.000Z");
  const reply = message("m2", "reply", "t2", "m1", "2026-12-11T09:05:00.000Z");

  it("keeps messages oldest first and replaces one that changes", () => {
    const first = applyBotMailEvent([], { type: "snapshot", messages: [reply, handoff] });
    expect(first.map((entry) => entry.id)).toEqual(["m1", "m2"]);
    const changed = applyBotMailEvent(first, {
      type: "upserted",
      message: { ...handoff, status: "answered" },
    });
    expect(changed.map((entry) => entry.status)).toEqual(["answered", "sent"]);
  });

  it("lists what a thread sent until a reply to it arrives", () => {
    expect(unansweredMessagesFrom([handoff], ThreadId.make("t1")).map((entry) => entry.id)).toEqual(
      ["m1"],
    );
    expect(unansweredMessagesFrom([handoff, reply], ThreadId.make("t1"))).toEqual([]);
    expect(unansweredMessagesFrom([handoff], ThreadId.make("t2"))).toEqual([]);
    const refused = { ...reply, status: "dropped" as const, dropReason: "loop" };
    expect(unansweredMessagesFrom([handoff, refused], ThreadId.make("t1"))).toEqual([handoff]);
  });
});
