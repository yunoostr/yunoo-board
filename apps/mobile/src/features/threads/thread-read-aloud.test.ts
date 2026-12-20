import { MessageId, ThreadId } from "@yunoo/contracts";
import type { ThreadFeedEntry } from "@yunoo/client-runtime/work-log/thread-feed";
import { describe, expect, it } from "vite-plus/test";

import { lastReadableReply } from "./thread-read-aloud";

function message(
  id: string,
  role: "user" | "assistant",
  text: string,
  streaming = false,
): ThreadFeedEntry {
  return {
    type: "message",
    id,
    createdAt: "2026-12-20T10:00:00.000Z",
    message: {
      id: MessageId.make(id),
      role,
      text,
      attachments: [],
      runId: null,
      streaming,
      visibility: "local",
      sourceThreadId: ThreadId.make("thread-1"),
      createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T10:00:00.000Z",
    },
  };
}

describe("lastReadableReply", () => {
  it("returns the latest assistant reply", () => {
    const feed = [
      message("a1", "assistant", "First"),
      message("u1", "user", "Thanks"),
      message("a2", "assistant", "Second"),
    ];
    expect(lastReadableReply(feed)).toEqual({ messageId: "a2", text: "Second" });
  });

  it("skips a reply with no words and ignores user messages", () => {
    const feed = [message("a1", "assistant", "Hello"), message("a2", "assistant", "  ")];
    expect(lastReadableReply(feed)?.messageId).toBe("a1");
    expect(lastReadableReply([message("u1", "user", "Hi")])).toBeNull();
  });

  it("offers nothing while the latest reply is still streaming", () => {
    const feed = [message("a1", "assistant", "Hello"), message("a2", "assistant", "Wor", true)];
    expect(lastReadableReply(feed)).toBeNull();
  });
});
