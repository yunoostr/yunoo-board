import { describe, expect, it } from "vite-plus/test";

import { isRead, isTooFast, NOTHING_SEEN, readOnBy, type Seen, seeMore } from "./reading";

const long = (below: number) => ({ height: 5_000, room: 500, below });
const after = (...belows: ReadonlyArray<number>) =>
  belows.reduce<Seen>((seen, below) => seeMore(seen, long(below)), NOTHING_SEEN);

describe("seeMore", () => {
  it("counts a text that fits as read once it is all on screen", () => {
    const partly = seeMore(NOTHING_SEEN, { height: 300, room: 500, below: 40 });
    expect(isRead(partly)).toBe(false);
    expect(isRead(seeMore(partly, { height: 300, room: 500, below: 0 }))).toBe(true);
  });

  it("does not count a text whose middle was jumped over", () => {
    expect(isRead(after(4_500, 0))).toBe(false);
    expect(after(4_500, 0).upTo).toBe(500);
    expect(isRead(after(4_500, 4_000, 0, 200, 0))).toBe(false);
  });

  it("does not count the end of a long text whose beginning was never on screen", () => {
    expect(after(0).upTo).toBe(0);
    expect(after(2_000, 1_600).upTo).toBe(0);
  });

  it("counts a long text as read once each part followed the one before", () => {
    const pages = [4_500, 4_000, 3_500, 3_000, 2_500, 2_000, 1_500, 1_000, 500];
    expect(isRead(after(...pages))).toBe(false);
    expect(isRead(after(...pages, 0))).toBe(true);
  });

  it("goes on from where it was after a jump there and back", () => {
    expect(after(4_500, 0, 4_100).upTo).toBe(900);
  });

  it("says nothing of a text further down than the screen, or not laid out yet", () => {
    expect(isRead(seeMore(NOTHING_SEEN, { height: 300, room: 500, below: 900 }))).toBe(false);
    expect(isRead(seeMore(NOTHING_SEEN, { height: 0, room: 500, below: 0 }))).toBe(false);
  });

  it("never takes a new layout for more than was seen", () => {
    const seen = after(4_500, 4_000);
    expect(seeMore(seen, { height: 9_000, room: 500, below: 0 }).upTo).toBe(1_000);
    expect(seeMore(seen, { height: 4_400, room: 500, below: 0 }).upTo).toBe(400);
  });
});

describe("isTooFast", () => {
  it("tells a scroll to the end from someone who reads", () => {
    expect(isTooFast(250, 16, 500)).toBe(true);
    expect(isTooFast(20, 16, 500)).toBe(false);
    expect(isTooFast(0, 0, 500)).toBe(false);
  });
});

describe("readOnBy", () => {
  it("goes to the beginning when it was not seen, from above or from below", () => {
    expect(readOnBy(NOTHING_SEEN, long(0))).toBe(-4_500);
    expect(readOnBy(NOTHING_SEEN, long(6_000))).toBe(1_500);
  });

  it("goes a page down, back to what was jumped over, and never past the end", () => {
    expect(readOnBy(after(4_500), long(4_500))).toBe(375);
    expect(readOnBy(after(4_500, 0), long(0))).toBe(-4_125);
    expect(readOnBy({ upTo: 4_900, height: 5_000 }, long(100))).toBe(100);
  });
});
