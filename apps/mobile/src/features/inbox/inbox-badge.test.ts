import { describe, expect, it } from "vite-plus/test";

import { inboxBadgeLabel } from "./inbox-badge";

describe("inboxBadgeLabel", () => {
  it.each([
    [0, null],
    [1, "1"],
    [99, "99"],
    [100, "99+"],
    [250, "99+"],
  ])("%i", (count, label) => {
    expect(inboxBadgeLabel(count)).toBe(label);
  });
});
