import { expect, it } from "vite-plus/test";

import {
  axisLabel,
  axisTicks,
  barAt,
  dayAndMonth,
  highestBar,
  restartMoment,
  stepBar,
} from "./usage-view";

it("reads the bar under the finger, and stays on the last one past the edge", () => {
  expect(barAt(0, 300, 30)).toBe(0);
  expect(barAt(255, 300, 30)).toBe(25);
  expect(barAt(300, 300, 30)).toBe(29);
  expect(barAt(-20, 300, 30)).toBe(0);
  expect(barAt(10, 0, 30)).toBeNull();
  expect(barAt(10, 300, 0)).toBeNull();
});

it("moves a screen reader from one day to the next", () => {
  expect(stepBar(null, 1, 30)).toBe(0);
  expect(stepBar(null, -1, 30)).toBe(29);
  expect(stepBar(29, 1, 30)).toBe(29);
  expect(stepBar(4, -1, 30)).toBe(3);
  expect(stepBar(null, 1, 0)).toBeNull();
});

it("names every day of a week, four of a month, and the month when a number is not enough", () => {
  expect(axisTicks(7)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(axisTicks(30)).toEqual([0, 10, 19, 29]);
  const month = { count: 30, hourly: false };
  expect(axisLabel("2026-12-01", month, "fr", "UTC")).toBe("1");
  expect(axisLabel("2026-12-01", { count: 90, hourly: false }, "en", "UTC")).toBe("Dec 1");
});

it("writes a day in the language of the app", () => {
  expect(dayAndMonth("2026-12-26", "en")).toBe("December 26");
  expect(dayAndMonth("2026-12-01", "fr")).toBe("1er décembre");
  expect(dayAndMonth("2026-12-11", "fr")).toBe("11 décembre");
});

it("finds the highest day, and none in a period without activity", () => {
  const day = (name: string, total: number) => ({ day: name, total, values: [] });
  expect(highestBar([day("a", 1), day("b", 3), day("c", 3)])?.day).toBe("b");
  expect(highestBar([day("a", 0)])).toBeNull();
});

it("says when a limit starts again: a time, then a weekday, then a date", () => {
  const now = Date.parse("2026-12-30T14:00:00Z");
  const at = (iso: string) => restartMoment(Date.parse(iso), now, "fr", "UTC");
  expect(at("2026-12-30T18:00:00Z")).toEqual({ kind: "time", label: "18 h" });
  // Some versions of the language data write "2:30", others "02:30".
  expect(at("2026-12-31T02:30:00Z").label).toMatch(/^0?2:30$/);
  expect(at("2027-01-01T18:00:00Z")).toEqual({ kind: "weekday", label: "vendredi" });
  expect(at("2027-01-06T10:00:00Z")).toEqual({ kind: "date", label: "6 janvier" });
  // A whole hour somewhere is half past in India.
  expect(
    restartMoment(Date.parse("2026-12-30T18:00:00Z"), now, "en-IN", "Asia/Kolkata").label,
  ).toMatch(/30/);
});
