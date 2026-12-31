import { describe, expect, it } from "vite-plus/test";

import { askSide, revealBy } from "./askPlace";

describe("askSide", () => {
  const covered = { top: 100, bottom: 120 };
  const side = (top: number, height: number | null = 300) =>
    askSide({ top, height, viewport: 800 }, covered);

  it("tells on which side a card is out of sight, and nothing while a part of it shows", () => {
    expect(side(200)).toBeNull();
    expect(side(-100)).toBeNull();
    expect(side(-170)).toBe("above");
    expect(side(620)).toBeNull();
    expect(side(660)).toBe("below");
  });

  it("knows a card that is not drawn yet, and one lower than what has to show", () => {
    expect(side(3_000, null)).toBe("below");
    expect(side(-3_000, null)).toBe("above");
    expect(side(120, 20)).toBeNull();
  });
});

describe("revealBy", () => {
  // 800 points high, a header of 100 and a keyboard of 300: 400 are left.
  const covered = { top: 100, bottom: 300, fieldBottom: null };
  const reveal = (top: number, card: number, fieldBottom: number | null = null) =>
    revealBy({ top, height: card + 14, viewport: 800 }, { ...covered, fieldBottom });

  it("leaves a card that stands whole over the keyboard where it is", () => {
    expect(reveal(100, 400)).toBe(0);
    expect(reveal(180, 200)).toBe(0);
  });

  it("brings the end of a card over the keyboard, or its top under the header", () => {
    expect(reveal(400, 200)).toBe(100);
    expect(reveal(40, 200)).toBe(-60);
  });

  it("shows the field of a card too tall for the room, with what fits of the question", () => {
    // The field ends 580 from the top of the card, before its last line.
    expect(reveal(100, 620, 580)).toBe(180);
    expect(reveal(-80, 620, 580)).toBe(0);
    expect(reveal(-300, 620, 580)).toBe(-220);
    expect(reveal(100, 620)).toBe(220);
  });

  it("waits for a card that was never drawn", () => {
    expect(revealBy({ top: 900, height: null, viewport: 800 }, covered)).toBe(0);
  });
});
