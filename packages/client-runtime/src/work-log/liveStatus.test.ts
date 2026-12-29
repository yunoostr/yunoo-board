import { describe, expect, it } from "vite-plus/test";

import { type LiveStatusItem, pickLiveActivity, shortThought } from "./liveStatus.ts";

const pick = (...newestFirst: ReadonlyArray<LiveStatusItem<string>>) =>
  pickLiveActivity(newestFirst);

describe("shortThought", () => {
  it("keeps one short sentence", () => {
    expect(shortThought("I check the settings.", false)).toBe("I check the settings");
    expect(shortThought("I check the", false)).toBeNull();
    expect(shortThought("I check the", true)).toBe("I check the");
    expect(shortThought("word ".repeat(200_000), true)).toBeNull();
    expect(shortThought("", true)).toBeNull();
  });
});

describe("pickLiveActivity", () => {
  it("prefers a thought over the newer step it explains", () => {
    expect(
      pick(
        { kind: "step", step: "run tests" },
        { kind: "thought", text: "I check the fix.", finished: true },
      ),
    ).toEqual({ thought: "I check the fix" });
  });

  it("falls back to the newest step, and to nothing before the first one", () => {
    expect(
      pick({ kind: "other" }, { kind: "step", step: "newer" }, { kind: "step", step: "older" }),
    ).toEqual({ step: "newer" });
    expect(pick()).toEqual({});
  });

  it("stops at the last message, and stays quiet while one is written", () => {
    expect(
      pick(
        { kind: "reply", text: "Done.", streaming: false },
        { kind: "thought", text: "Old thought.", finished: true },
      ),
    ).toEqual({});
    expect(pick({ kind: "reply", text: "Wri", streaming: true })).toEqual({ replying: true });
  });
});
