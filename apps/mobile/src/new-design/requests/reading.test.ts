import { describe, expect, it } from "vite-plus/test";

import { nextReading, readOnBy } from "./reading";

const long = (below: number) => ({ height: 1_500, room: 500, below });

describe("nextReading", () => {
  it("counts a text that fits as read once it is all on screen", () => {
    expect(nextReading("unread", { height: 300, room: 500, below: 0 })).toBe("read");
    expect(nextReading("unread", { height: 300, room: 500, below: 40 })).toBe("started");
  });

  it("does not count the end of a long text whose beginning was never on screen", () => {
    expect(nextReading("unread", long(0))).toBe("unread");
    expect(nextReading("unread", long(600))).toBe("unread");
  });

  it("counts a long text as read when its end follows its beginning", () => {
    const started = nextReading("unread", long(1_000));
    expect(started).toBe("started");
    expect(nextReading(started, long(300))).toBe("started");
    expect(nextReading(started, long(0))).toBe("read");
  });

  it("says nothing of a text further down than the screen, or not laid out yet", () => {
    expect(nextReading("unread", long(4_000))).toBe("unread");
    expect(nextReading("unread", { height: 0, room: 500, below: 0 })).toBe("unread");
  });

  it("measures again when a larger text size makes it longer before it was read", () => {
    const started = nextReading("unread", { height: 480, room: 500, below: 30 });
    expect(started).toBe("started");
    expect(nextReading(started, { height: 900, room: 500, below: 430 })).toBe("started");
  });
});

describe("readOnBy", () => {
  it("goes to the beginning first, then a page at a time, never past the end", () => {
    expect(readOnBy("unread", long(0))).toBe(-1_000);
    expect(readOnBy("unread", long(4_000))).toBe(3_000);
    expect(readOnBy("started", long(1_000))).toBe(375);
    expect(readOnBy("started", long(120))).toBe(120);
  });
});
