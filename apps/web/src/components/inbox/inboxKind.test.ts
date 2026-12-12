import { describe, expect, it } from "vite-plus/test";

import { INBOX_KIND_ORDER } from "./inbox.logic";
import { inboxBouilleState } from "./inboxKind";

describe("inboxBouilleState", () => {
  it.each(INBOX_KIND_ORDER)("%s waits while open and is done once decided", (kind) => {
    const update = kind === "task-done" || kind === "preview-ready";
    const open = { kind, doneAt: null };
    expect(inboxBouilleState(open)).toBe(update ? "done" : "waiting");
    expect(inboxBouilleState({ ...open, doneAt: "2026-12-10T09:00:00.000Z" })).toBe("done");
    expect(inboxBouilleState({ ...open, outcome: "approved" })).toBe("done");
  });
});
