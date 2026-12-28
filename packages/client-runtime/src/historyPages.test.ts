import {
  type AutomationHistoryEntry,
  automationHistoryPlace,
  type AutomationHistoryResult,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  hasOlder,
  type HistoryPage,
  type HistoryRange,
  isSettled,
  LATEST,
  linesOf,
  withOlder,
  withRead,
} from "./historyPages.ts";

const PAGE = 50;
const START = Date.parse("2026-12-23T10:00:00Z");
const at = (second: number) => DateTime.formatIso(DateTime.makeUnsafe(START + second * 1_000));
/** Three runs a second: pages end in the middle of one. */
const run = (number: number, endedAt: string | null = "2026-12-23T12:00:00.000Z") =>
  ({
    kind: "run",
    runId: `r${String((number * 7919) % 100_003).padStart(6, "0")}`,
    version: 1,
    status: endedAt === null ? "running" : "completed",
    startedAt: at(Math.floor(number / 3)),
    endedAt,
    resumesAt: null,
    did: [],
    detail: null,
  }) satisfies AutomationHistoryEntry;
const start = (id: string, minute: number) =>
  ({
    kind: "event",
    id,
    event: {
      kind: "skipped",
      reason: "",
      firstAt: "2026-12-23T09:00:00.000Z",
      lastAt: at(minute * 60),
      count: 1,
    },
  }) satisfies AutomationHistoryEntry;
const runs = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => run(from + index));

/** A server that holds `entries`, as `AutomationHistory.page` answers. */
const server = (entries: ReadonlyArray<AutomationHistoryEntry>, knowsUntil = true) => {
  const all = new Map<string, AutomationHistoryEntry>();
  const add = (more: ReadonlyArray<AutomationHistoryEntry>) => {
    for (const entry of more) all.set(entry.kind === "run" ? entry.runId : entry.id, entry);
  };
  add(entries);
  let reads = 0;
  const read = ({ before, until }: HistoryRange): AutomationHistoryResult => {
    reads += 1;
    const bound = knowsUntil ? until : undefined;
    const places = [...all.values()]
      .map((entry) => ({ entry, place: automationHistoryPlace(entry) }))
      .filter(
        ({ place }) =>
          (before === undefined || place < before) && (bound === undefined || place >= bound),
      )
      .toSorted((a, b) => (a.place < b.place ? 1 : -1));
    const isCut = places.length > PAGE;
    const shown = places.slice(0, isCut && bound !== undefined ? PAGE / 2 : PAGE);
    return { entries: shown.map(({ entry }) => entry), next: isCut ? shown.at(-1)!.place : null };
  };
  /** Every page that can change, read again until none is cut any more. */
  const refresh = (pages: ReadonlyArray<HistoryPage<AutomationHistoryEntry>>) => {
    let now = pages;
    for (let round = 0; round < 20; round += 1) {
      const before = now;
      for (const page of before) {
        if (!isSettled(page)) now = withRead(now, page, read(page));
      }
      if (now.length === before.length && now.every((page) => page.isRead)) return now;
    }
    throw new Error("The pages never settle.");
  };
  return { add, refresh, read, all, reads: () => reads };
};

const shownOf = (pages: ReadonlyArray<HistoryPage<AutomationHistoryEntry>>) =>
  linesOf(pages).flat();
const placesOf = (entries: Iterable<AutomationHistoryEntry>) =>
  [...entries].map(automationHistoryPlace).toSorted((a, b) => (a < b ? 1 : -1));

describe("the pages of a history", () => {
  it("lose no line and repeat none, over 5,000 runs that others keep joining", () => {
    const held = server(runs(0, 5_000));
    let pages = held.refresh(LATEST);
    const last = automationHistoryPlace(shownOf(pages).at(-1)!);
    let next = 5_000;
    while (hasOlder(pages)) {
      const had = placesOf(shownOf(pages));
      held.add(runs(next, 7));
      next += 7;
      pages = held.refresh(withOlder(pages));
      const now = new Set(placesOf(shownOf(pages)));
      expect(had.filter((place) => !now.has(place))).toEqual([]);
    }
    expect(shownOf(pages).map(automationHistoryPlace)).toEqual(placesOf(held.all.values()));
    expect(pages.every((page) => (page.entries?.length ?? 0) <= PAGE)).toBe(true);
    expect(last).not.toBe("");
  });

  it("read again only the latest one, and those that still change", () => {
    const held = server([run(0, null), ...runs(1, 199)]);
    let pages = held.refresh(LATEST);
    while (hasOlder(pages)) pages = held.refresh(withOlder(pages));
    expect(pages).toHaveLength(4);
    expect(pages.map(isSettled)).toEqual([false, true, true, false]);
    const before = held.reads();
    pages = held.refresh(pages);
    expect(held.reads() - before).toBe(2);
    held.add([run(0)]);
    pages = held.refresh(pages);
    expect(pages.map(isSettled)).toEqual([false, true, true, true]);
  });

  it("keep the lines of a page cut in two while the second half is read", () => {
    const held = server(runs(0, 60));
    let pages = held.refresh(LATEST);
    const had = placesOf(shownOf(pages));
    held.add(runs(60, 3));
    pages = withRead(pages, pages[0]!, held.read(pages[0]!));
    expect(pages).toHaveLength(2);
    const now = placesOf(shownOf(pages));
    // What came is there, and what was there too, but what the second read brings.
    expect(now.length).toBeGreaterThan(PAGE - 3);
    expect(now.at(-1)).toBe(had.at(-1));
    expect(isSettled(pages[1]!)).toBe(false);
  });

  it.each([1, 7, PAGE + 5])("keep every line of a whole history that %i more join", (count) => {
    const held = server(runs(0, PAGE));
    let pages = held.refresh(LATEST);
    const had = placesOf(shownOf(pages));
    expect(hasOlder(pages)).toBe(false);
    held.add(runs(PAGE, count));
    // Before the rest is read, and after.
    pages = withRead(pages, pages[0]!, held.read(pages[0]!));
    const now = new Set(placesOf(shownOf(pages)));
    expect(had.filter((place) => !now.has(place))).toEqual([]);
    expect(hasOlder(pages)).toBe(false);
    pages = held.refresh(pages);
    expect(shownOf(pages).map(automationHistoryPlace)).toEqual(placesOf(held.all.values()));
    expect(hasOlder(pages)).toBe(false);
  });

  it("show once a start that did not happen again, where it last did not", () => {
    const held = server([...runs(0, 120), start("7", 0)]);
    let pages = held.refresh(LATEST);
    while (hasOlder(pages)) pages = held.refresh(withOlder(pages));
    expect(shownOf(pages).at(-1)?.kind).toBe("event");
    held.add([start("7", 600)]);
    pages = held.refresh(pages);
    expect(shownOf(pages).filter((entry) => entry.kind === "event")).toHaveLength(1);
    expect(shownOf(pages)[0]?.kind).toBe("event");
  });

  it("read an older server, which does not know where a page ends", () => {
    const held = server(runs(0, 130), false);
    let pages = held.refresh(LATEST);
    while (hasOlder(pages)) {
      held.add(runs(130 + pages.length * 40, 40));
      pages = held.refresh(withOlder(pages));
    }
    expect(shownOf(pages).map(automationHistoryPlace)).toEqual(placesOf(held.all.values()));
  });

  it("leave alone a read of a range that is no longer a page", () => {
    const held = server(runs(0, 60));
    const pages = held.refresh(LATEST);
    expect(withRead(pages, {}, held.read({}))).toEqual(pages);
  });
});
