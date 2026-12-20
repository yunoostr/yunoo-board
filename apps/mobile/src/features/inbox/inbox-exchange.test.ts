import { BotId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { exchangeMessageTitle, exchangeParticipantIds, joinNames } from "./inbox-exchange";

const message = (from: string, to: string) => ({
  fromBotId: BotId.make(from),
  toBotId: BotId.make(to),
});

describe("exchangeParticipantIds", () => {
  it("lists each bot once, in order of appearance", () => {
    expect(
      exchangeParticipantIds([
        message("arthur", "romane"),
        message("romane", "arthur"),
        message("arthur", "romane"),
      ]),
    ).toEqual([BotId.make("arthur"), BotId.make("romane")]);
  });
});

describe("exchangeMessageTitle", () => {
  it("falls back to the first line of the body", () => {
    expect(exchangeMessageTitle({ subject: " Review ", body: "x" })).toBe("Review");
    expect(exchangeMessageTitle({ subject: "", body: "\nFirst\nSecond" })).toBe("First");
  });
});

describe("joinNames", () => {
  it.each([
    [[], ""],
    [["Arthur"], "Arthur"],
    [["Arthur", "Romane"], "Arthur and Romane"],
    [["Arthur", "Romane", "Lea"], "Arthur, Romane and Lea"],
  ])("%j", (names, expected) => {
    expect(joinNames(names, "and")).toBe(expected);
  });
});
