import { describe, expect, it } from "vite-plus/test";

import { arrangeHeaderItems, type FrameHeaderButton, type FrameHeaderMenu } from "./header-items";

const button = (label: string, extra: Partial<FrameHeaderButton> = {}): FrameHeaderButton => ({
  kind: "button",
  key: label,
  label,
  icon: { type: "symbol", name: "pencil" },
  onPress: () => {},
  ...extra,
});

const more: FrameHeaderMenu = {
  kind: "menu",
  key: "thread-menu",
  label: "Thread actions",
  icon: { type: "symbol", name: "ellipsis" },
  items: [{ id: "archive", title: "Archive", onPress: () => {} }],
};

const keys = (items: ReturnType<typeof arrangeHeaderItems>) => items.map((item) => item.key);
const rows = (items: ReturnType<typeof arrangeHeaderItems>) =>
  items.flatMap((item) => (item.kind === "menu" ? item.items.map((row) => row.title) : []));

describe("arrangeHeaderItems", () => {
  it("shows up to three controls as they are", () => {
    const items = [button("Find"), button("Files"), button("Edit")];
    expect(arrangeHeaderItems(items, "More")).toEqual(items);
  });

  it("puts what does not fit in one menu, losing nothing", () => {
    const arranged = arrangeHeaderItems(
      ["A", "B", "C", "D"].map((label) => button(label)),
      "More",
    );
    expect(keys(arranged)).toEqual(["A", "B", "frame-more"]);
    expect(rows(arranged)).toEqual(["C", "D"]);
  });

  it("adds the rows to the page's own menu", () => {
    const arranged = arrangeHeaderItems([button("A"), button("B"), button("C"), more], "More");
    expect(keys(arranged)).toEqual(["A", "B", "thread-menu"]);
    expect(rows(arranged)).toEqual(["C", "Archive"]);
  });

  it("keeps the main action and a running one in sight, the main one last", () => {
    const arranged = arrangeHeaderItems(
      [
        button("A"),
        button("B"),
        button("Sync", { loading: true }),
        button("Save", { prominent: true }),
      ],
      "More",
    );
    expect(keys(arranged)).toEqual(["Sync", "frame-more", "Save"]);
    expect(rows(arranged)).toEqual(["A", "B"]);
  });

  it("sends an action meant for the menu there even when there is room", () => {
    const arranged = arrangeHeaderItems([button("Refresh", { overflowOnly: true })], "More");
    expect(rows(arranged)).toEqual(["Refresh"]);
  });
});
