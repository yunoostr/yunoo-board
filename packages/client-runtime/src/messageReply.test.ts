import {
  EnvironmentId,
  MessageId,
  ThreadId,
  TurnItemId,
  type ComposerContextRecord,
  ComposerContextId,
} from "@yunoo/contracts";
import { formatComposerContextReference } from "@yunoo/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import { messageWithReply, responseContextRecord, takeReply } from "./messageReply.ts";

const reply = (id: string, text = "Seven sign-ups cover it.") =>
  responseContextRecord({
    citation: {
      version: 1,
      environmentId: EnvironmentId.make("environment-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make(id),
      text,
      prefix: "",
      suffix: "",
      start: 0,
      end: text.length,
    },
    itemId: TurnItemId.make(`item-${id}`),
    subagents: [],
  });
const mention: ComposerContextRecord = {
  version: 1,
  kind: "mention",
  contextId: ComposerContextId.make("mention-1"),
  label: "notes.md",
  path: "notes.md",
};

describe("a reply inside its message", () => {
  it("comes back out as it went in", () => {
    const text = `see ${formatComposerContextReference(mention)}`;
    const context = { version: 1 as const, records: [mention] };
    const replyTo = reply("message-1");
    const sent = messageWithReply(text, context, replyTo);

    expect(sent.context?.records).toEqual([replyTo, mention]);
    expect(takeReply(sent.text, sent.context)).toEqual({ text, context, replyTo });
  });

  it("leaves no empty context behind when the reply was all of it", () => {
    const sent = messageWithReply("yes", undefined, reply("message-1"));
    expect(takeReply(sent.text, sent.context)).toEqual({
      text: "yes",
      context: undefined,
      replyTo: reply("message-1"),
    });
  });

  it("stays in the text when it does not lead it, or when its record is missing", () => {
    const replyTo = reply("message-1");
    const inside = `about ${formatComposerContextReference(replyTo)}`;
    const context = { version: 1 as const, records: [replyTo] };
    expect(takeReply(inside, context)).toEqual({ text: inside, context, replyTo: undefined });
    const leading = `${formatComposerContextReference(replyTo)} yes`;
    expect(takeReply(leading, undefined).text).toBe(leading);
  });

  it("changes nothing in a message that answers none", () => {
    expect(messageWithReply("hello", undefined, undefined)).toEqual({
      text: "hello",
      context: undefined,
    });
  });
});
