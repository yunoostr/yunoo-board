import { CommandId, EnvironmentId, MessageId, ProjectId, ThreadId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

const phone = vi.hoisted(() => ({
  files: new Map<string, string>(),
  enqueue: vi.fn<(message: object) => Promise<void>>(),
}));
vi.mock("expo-file-system", () => ({
  Paths: { document: "documents" },
  File: class {
    readonly name: string;
    constructor(_: string, name: string) {
      this.name = name;
    }
    get exists() {
      return phone.files.has(this.name);
    }
    textSync() {
      return phone.files.get(this.name)!;
    }
    writeSync(text: string) {
      phone.files.set(this.name, text);
    }
    moveSync(to: { readonly name: string }) {
      phone.files.set(to.name, phone.files.get(this.name)!);
      phone.files.delete(this.name);
    }
  },
}));
vi.mock("../../state/thread-outbox", () => ({ enqueueThreadOutboxMessage: phone.enqueue }));

import { commentsKey, designComments, handOver } from "./design-comments";

const environmentId = EnvironmentId.make("here");
const key = commentsKey(environmentId, { type: "project", projectId: ProjectId.make("shop") });
const comment = { id: "one", elementId: "title", at: { x: 0, y: 0 }, text: "Shorter" };
const sent = {
  commandId: CommandId.make("command"),
  messageId: MessageId.make("message"),
  environmentId,
  threadId: ThreadId.make("thread"),
  runtimeMode: "full-access",
  interactionMode: "default",
  botName: "Nora",
  text: "1. Shorter",
  records: [],
  commentIds: ["one"],
} as const;

it("keeps a comment on the phone until the outbox has it, and hands it over once", async () => {
  designComments.add(key, comment);
  expect([...phone.files.keys()]).toEqual(["design-comments.json"]);

  phone.enqueue.mockRejectedValueOnce(new Error("The phone is full."));
  designComments.startSending(key, sent);
  expect(await handOver(key, sent)).toBe(false);
  expect(designComments.read(key)).toEqual({ comments: [comment], sending: null });

  phone.enqueue.mockClear();
  phone.enqueue.mockResolvedValueOnce();
  designComments.startSending(key, sent);
  const first = handOver(key, sent);
  expect(await handOver(key, sent)).toBeNull();
  expect(await first).toBe(true);
  expect(phone.enqueue).toHaveBeenCalledOnce();
  expect(phone.enqueue.mock.calls[0]![0]).toMatchObject({
    commandId: "command",
    messageId: "message",
    dispatchMode: "queue",
    context: { version: 1, records: [] },
  });
  expect(designComments.read(key)).toEqual({ comments: [], sending: null });
});
