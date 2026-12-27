import type { AutomationGraph } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { afterSaves, draftKeeper, draftSaver, type SaveOutcome } from "./automationDraftSaves";

const graph = (name: string): AutomationGraph => ({
  trigger: { type: "manual" },
  steps: [{ id: name, title: name, type: "notify", message: [] }],
  links: [],
});

/** A server's draft: one revision, a save on an older one is a conflict. Answers wait for `answer`. */
const server = (start: { graph: AutomationGraph; revision: number }) => {
  const state = { ...start };
  const sent: Array<{ graph: AutomationGraph; revision: number }> = [];
  const waiting: Array<() => void> = [];
  let slow = false;
  const send = (next: AutomationGraph, revision: number) =>
    new Promise<SaveOutcome>((resolve) => {
      sent.push({ graph: next, revision });
      const answer = () => {
        if (revision !== state.revision) return resolve({ kind: "conflict" });
        state.graph = next;
        state.revision += 1;
        resolve({ kind: "saved", revision: state.revision });
      };
      if (slow) waiting.push(answer);
      else answer();
    });
  return {
    state,
    sent,
    send,
    slow: (on: boolean) => {
      slow = on;
    },
    answer: () => waiting.shift()?.(),
  };
};

const noted = () => {
  const events: Array<string> = [];
  return {
    events,
    on: {
      saved: () => events.push("saved"),
      conflict: () => events.push("conflict"),
      failed: () => events.push("failed"),
    },
  };
};

describe("the saves of a draft", () => {
  it("waits for a slow save, then sends the next change on the revision it gave", async () => {
    const at = server({ graph: graph("a"), revision: 1 });
    const { events, on } = noted();
    const saver = draftSaver("slow", { graph: graph("a"), revision: 1 }, at.send, on);
    at.slow(true);
    const first = saver.save(graph("b"));
    const second = saver.save(graph("c"));
    await Promise.resolve();
    expect(at.sent).toHaveLength(1);
    at.answer();
    await first;
    await Promise.resolve();
    at.answer();
    await second;
    expect(at.sent.map((each) => each.revision)).toEqual([1, 2]);
    expect(at.state.revision).toBe(3);
    expect(events).toEqual(["saved", "saved"]);
  });

  it("opened again at once, reads only once what the last editor sent is saved", async () => {
    const at = server({ graph: graph("a"), revision: 1 });
    at.slow(true);
    const leaving = draftSaver("reopen", { graph: graph("a"), revision: 1 }, at.send, noted().on);
    void leaving.save(graph("b"));
    let read = false;
    const reading = afterSaves("reopen").then(() => {
      read = true;
    });
    await Promise.resolve();
    expect(read).toBe(false);
    at.answer();
    await reading;
    const again = draftSaver("reopen", { ...at.state }, at.send, noted().on);
    at.slow(false);
    await again.save(graph("c"));
    expect(at.state.graph).toEqual(graph("c"));
  });

  it("left within the half second, sends what was waiting at once", async () => {
    const at = server({ graph: graph("a"), revision: 1 });
    const saver = draftSaver("leave", { graph: graph("a"), revision: 1 }, at.send, noted().on);
    void saver.save(graph("b"));
    await afterSaves("leave");
    expect(at.state.graph).toEqual(graph("b"));
  });

  it("changed in another window, erases nothing and says so until one version is chosen", async () => {
    const at = server({ graph: graph("a"), revision: 1 });
    const { events, on } = noted();
    const mine = draftSaver("two", { graph: graph("a"), revision: 1 }, at.send, on);
    const theirs = draftSaver("two-other", { graph: graph("a"), revision: 1 }, at.send, noted().on);
    await theirs.save(graph("theirs"));
    await mine.save(graph("mine"));
    expect(events).toEqual(["conflict"]);
    expect(at.state.graph).toEqual(graph("theirs"));
    // Nothing more is sent on the old revision while the conflict stands.
    await mine.save(graph("mine, again"));
    expect(at.sent).toHaveLength(2);
    mine.keepMine(at.state.revision);
    await mine.save(graph("mine, again"));
    expect(at.state.graph).toEqual(graph("mine, again"));
  });

  it("kept after a conflict from Apply, sends this window's version even if it had saved it", async () => {
    const at = server({ graph: graph("a"), revision: 1 });
    const mine = draftSaver("kept", { graph: graph("a"), revision: 1 }, at.send, noted().on);
    await mine.save(graph("mine"));
    // The other window saves after it; this one's Apply then finds a conflict.
    const theirs = draftSaver("kept-other", { ...at.state }, at.send, noted().on);
    await theirs.save(graph("theirs"));
    mine.block();
    expect(await mine.save(graph("mine"))).toBe("conflict");
    mine.keepMine(at.state.revision);
    expect(await mine.save(graph("mine"))).toBe("saved");
    expect(at.state.graph).toEqual(graph("mine"));
  });

  it("in two windows that each keep their own, the last kept is what the server has", async () => {
    const at = server({ graph: graph("a"), revision: 1 });
    const one = draftSaver("one", { graph: graph("a"), revision: 1 }, at.send, noted().on);
    const two = draftSaver("two-windows", { graph: graph("a"), revision: 1 }, at.send, noted().on);
    await one.save(graph("one"));
    expect(await two.save(graph("two"))).toBe("conflict");
    two.keepMine(at.state.revision);
    await two.save(graph("two"));
    expect(await one.save(graph("one, more"))).toBe("conflict");
    one.keepMine(at.state.revision);
    await one.save(graph("one, more"));
    expect(at.state.graph).toEqual(graph("one, more"));
  });

  it("whose send never answers, says it failed after a while and saves the next", async () => {
    const { events, on } = noted();
    let calls = 0;
    const saver = draftSaver(
      "silent",
      { graph: graph("a"), revision: 1 },
      (_graph, revision) => {
        calls += 1;
        return calls === 1
          ? new Promise<SaveOutcome>(() => {})
          : Promise.resolve({ kind: "saved", revision: revision + 1 });
      },
      on,
      { answerWithinMs: 20 },
    );
    expect(await saver.save(graph("b"))).toBe("failed");
    expect(events).toEqual(["failed"]);
    expect(await saver.save(graph("b"))).toBe("saved");
  });

  it("whose send answered after the delay, goes on without a word: it was not a conflict", async () => {
    const at = server({ graph: graph("a"), revision: 1 });
    const { events, on } = noted();
    at.slow(true);
    const saver = draftSaver(
      "late",
      { graph: graph("a"), revision: 1 },
      at.send,
      { ...on, reread: async () => ({ graph: at.state.graph, revision: at.state.revision }) },
      { answerWithinMs: 20 },
    );
    expect(await saver.save(graph("b"))).toBe("failed");
    // The server took it after all.
    at.answer();
    at.slow(false);
    expect(await saver.save(graph("c"))).toBe("saved");
    expect(at.state.graph).toEqual(graph("c"));
    expect(events).toEqual(["failed", "saved"]);
  });
});

describe("draftKeeper", () => {
  it("asks once for what comes together, and again only after a failure", async () => {
    const answers = ["failed", "kept"] as const;
    let asked = 0;
    const keeper = draftKeeper(() => Promise.resolve(answers[asked++] ?? "conflict"), {
      isKept: false,
    });
    expect(await Promise.all([keeper.keep(), keeper.keep()])).toEqual(["failed", "failed"]);
    expect(keeper.isKept()).toBe(false);
    expect(await Promise.all([keeper.keep(), keeper.keep()])).toEqual(["kept", "kept"]);
    expect(asked).toBe(2);
    expect(keeper.isKept()).toBe(true);
  });

  it("asks over the version the owner chose theirs over, each time after", async () => {
    const asked: Array<string | undefined> = [];
    const keeper = draftKeeper(
      (over) => {
        asked.push(over);
        return Promise.resolve(asked.length < 3 ? "failed" : "kept");
      },
      { isKept: false },
    );
    await keeper.keep();
    keeper.over("s2");
    await keeper.keep();
    expect(await keeper.keep()).toBe("kept");
    expect(asked).toEqual([undefined, "s2", "s2"]);
  });

  it("asks nothing for a draft that is its owner's already", async () => {
    const keep = () => Promise.reject(new Error("asked"));
    expect(await draftKeeper(keep, { isKept: true }).keep()).toBe("kept");
    const applied = draftKeeper(keep, { isKept: false });
    applied.settle();
    expect(await applied.keep()).toBe("kept");
  });
});
