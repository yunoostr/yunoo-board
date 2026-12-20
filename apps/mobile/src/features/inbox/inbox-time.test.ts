import { describe, expect, it } from "vite-plus/test";

import { formatInboxTime } from "./inbox-time";

describe("formatInboxTime", () => {
  const now = new Date(2026, 11, 20, 12, 0);
  it("shows the time of day for today", () => {
    expect(formatInboxTime(new Date(2026, 11, 20, 9, 40).toISOString(), "en-GB", now)).toBe("9:40");
  });
  it("shows the date for an earlier day", () => {
    expect(formatInboxTime(new Date(2026, 11, 19, 23, 0).toISOString(), "en-GB", now)).toBe(
      "19 Dec",
    );
  });
});
