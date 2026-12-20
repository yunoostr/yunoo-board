import { describe, expect, it } from "vite-plus/test";

import { jumpTarget } from "./threadKeyboardShortcuts";

describe("jumpTarget", () => {
  it("points the n-th jump shortcut at the n-th target of the list", () => {
    const targets = ["a", "b", "c"];
    expect(jumpTarget(targets, "thread.jump.1")).toBe("a");
    expect(jumpTarget(targets, "thread.jump.3")).toBe("c");
    expect(jumpTarget(targets, "thread.jump.4")).toBeNull();
  });

  it("ignores a command that is not a jump", () => {
    expect(jumpTarget(["a"], "newTask")).toBeNull();
  });
});
