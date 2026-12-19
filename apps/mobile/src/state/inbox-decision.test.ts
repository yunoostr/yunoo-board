import { EnvironmentId, type InboxItem, InboxItemId } from "@yunoo/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { appAtomRegistry } from "./atom-registry";
import { inboxDecision, sentDecisionsAtom } from "./inbox-decision";

const environmentId = EnvironmentId.make("env");
const item = (id: string) => ({ id: InboxItemId.make(id) }) as InboxItem;
const sent = () => appAtomRegistry.get(sentDecisionsAtom);

/** What the block does around a command: begin, run, then settle or roll back. */
async function send(
  decision: ReturnType<typeof inboxDecision>,
  run: () => Promise<"ok" | "failed">,
  draft?: { readonly text: string },
) {
  if (!decision.begin("answered", draft)) return false;
  const result = await run().finally(decision.settle);
  if (result === "ok") return true;
  decision.rollback("The answer was not sent");
  return false;
}

describe("inboxDecision", () => {
  beforeEach(() => {
    appAtomRegistry.set(sentDecisionsAtom, []);
  });

  it("records the answer as sent with its draft", () => {
    const decision = inboxDecision(environmentId, item("a1"));
    expect(decision.begin("answered", { text: "Wait for Léa" })).toBe(true);
    expect(sent()).toMatchObject([
      { id: "a1", outcome: "answered", draft: { text: "Wait for Léa" } },
    ]);
  });

  it("puts the item back and restores the draft and the error when the send fails", async () => {
    const decision = inboxDecision(environmentId, item("a2"));
    expect(await send(decision, async () => "failed", { text: "Wait for Léa" })).toBe(false);
    expect(sent()).toEqual([]);
    expect(decision.failed()).toEqual({
      draft: { text: "Wait for Léa" },
      error: "The answer was not sent",
    });
    // The next attempt starts clean.
    expect(decision.begin("answered")).toBe(true);
    expect(decision.failed()).toBeUndefined();
  });

  it("sends once when pressed twice before the first answer returns", async () => {
    const decision = inboxDecision(environmentId, item("a3"));
    const runs: Array<() => void> = [];
    const run = () => new Promise<"ok">((resolve) => runs.push(() => resolve("ok")));
    const first = send(decision, run);
    const second = send(decision, run);
    expect(runs).toHaveLength(1);
    expect(await second).toBe(false);
    runs[0]?.();
    expect(await first).toBe(true);
    expect(sent()).toHaveLength(1);
  });

  it("answers another item while the first is in flight, and the same one after it settles", async () => {
    const first = inboxDecision(environmentId, item("a4"));
    expect(first.begin("answered")).toBe(true);
    expect(inboxDecision(environmentId, item("a4-other")).begin("answered")).toBe(true);
    first.settle();
    expect(first.begin("answered")).toBe(true);
  });
});
