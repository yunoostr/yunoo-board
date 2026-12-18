import { EnvironmentId, type InboxItem, InboxItemId, ThreadId, ProjectId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";

const toasts = vi.hoisted(() => ({ added: [] as Array<{ type: string; title: string }> }));
vi.mock(import("../components/ui/toast"), async (original) => ({
  ...(await original()),
  toastManager: {
    add: (toast: { type: string; title: string }) => toasts.added.push(toast),
  } as never,
}));

import { inboxDecision } from "./inbox";

const environmentId = EnvironmentId.make("mac");
const item = {
  id: Schema.decodeSync(InboxItemId)("i1"),
  threadId: Schema.decodeSync(ThreadId)("t1"),
  projectId: Schema.decodeSync(ProjectId)("p1"),
} as InboxItem;

describe("inboxDecision", () => {
  it("keeps the typed draft through a failed send, with an error toast", () => {
    const decision = inboxDecision(environmentId, item);
    decision.begin("answered", { text: "my answer" });
    expect(decision.restored()).toBeUndefined();
    decision.rollback("The answer was not sent", "offline");
    expect(toasts.added).toMatchObject([
      { type: "error", title: "The answer was not sent", description: "offline" },
    ]);
    expect(inboxDecision(environmentId, item).restored()).toEqual({ text: "my answer" });
  });

  it("forgets the draft of a failed send once the answer goes out again", () => {
    const decision = inboxDecision(environmentId, item);
    decision.begin("answered", { text: "again" });
    expect(decision.restored()).toBeUndefined();
  });
});
