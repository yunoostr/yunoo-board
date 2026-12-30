import { describe, expect, it } from "vite-plus/test";

import { railPageOf } from "./railPage";

describe("railPageOf", () => {
  it.each([
    ["/", "threads"],
    ["/mac/thread-1", "threads"],
    ["/draft/draft-1", "threads"],
    ["/bots/mac/felix", "threads"],
    ["/bots/mac/felix/profile", "threads"],
    ["/bots", "team"],
    ["/bots/new", "threads"],
    ["/inbox", "inbox"],
    ["/automations/mac/run-1", "automations"],
    ["/settings/general", "settings"],
    ["/constructor", "threads"],
  ])("%s lights %s", (pathname, page) => {
    expect(railPageOf(pathname)).toBe(page);
  });
});
