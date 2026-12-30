import { describe, expect, it } from "vite-plus/test";

import { openedPlace } from "./opened-place";

const thread = {
  key: "thread-1",
  name: "Thread",
  params: { environmentId: "laptop", threadId: "glaze" },
};

describe("openedPlace", () => {
  it("is the page on top that is in a space, under the sheets that cover it", () => {
    const opened = openedPlace([{ key: "home", name: "Home" }, thread]);
    expect(opened?.place).toEqual({
      kind: "thread",
      environmentId: "laptop",
      threadId: "glaze",
    });
    expect(openedPlace([thread, { key: "sheet", name: "SettingsSheet" }])).toEqual(opened);
  });

  it("changes with the thread the same page shows", () => {
    const other = { ...thread, params: { ...thread.params, threadId: "kiln" } };
    expect(openedPlace([other])?.key).not.toBe(openedPlace([thread])?.key);
  });

  it("is none on the lists, or without what tells the page", () => {
    expect(openedPlace([{ key: "home", name: "Home" }])).toBeNull();
    expect(openedPlace([{ key: "thread-2", name: "Thread", params: {} }])).toBeNull();
  });
});
