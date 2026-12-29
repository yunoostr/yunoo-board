import { BOT_COLORS } from "@yunoo/contracts";
import type { BotLook } from "@yunoo/shared/botLook";
import { describe, expect, it } from "vite-plus/test";

import { randomBotLook } from "./randomBotLook";

describe("randomBotLook", () => {
  const current: BotLook = { shape: "drop", color: "#f3cb3e", accessory: "beret" };

  it("changes the shape, the color and the accessory, and never draws a bare head", () => {
    for (let n = 0; n < 200; n += 1) {
      const next = randomBotLook(current);
      expect(next.shape).not.toBe(current.shape);
      expect(next.color).not.toBe(current.color);
      expect(next.accessory).not.toBe(current.accessory);
      expect(next.accessory).not.toBe("none");
    }
  });

  it("draws a free color while there is one, any other one after that", () => {
    const [free] = BOT_COLORS;
    const others = BOT_COLORS.slice(1);
    for (let n = 0; n < 50; n += 1) {
      expect(randomBotLook(current, others).color).toBe(free);
      expect(randomBotLook(current, BOT_COLORS).color).not.toBe(current.color);
    }
  });
});
