import { type Bot, BotGroupId, BotId, IsoDateTime } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  applyBotEvent,
  botLayoutStatus,
  completeBotLayout,
  moveBotInLayout,
  removeBotGroup,
} from "./bots.ts";

const decodeBotId = Schema.decodeSync(BotId);
const decodeIso = Schema.decodeSync(IsoDateTime);

const bot = (id: string, createdAt: string, name = id): Bot => ({
  id: decodeBotId(id),
  name,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: decodeIso(createdAt),
  updatedAt: decodeIso(createdAt),
});

describe("applyBotEvent", () => {
  const arthur = bot("arthur", "2026-12-10T09:00:00.000Z");
  const thomas = bot("thomas", "2026-12-10T10:00:00.000Z");

  it("keeps bots oldest first through every kind of event", () => {
    const first = applyBotEvent([], {
      type: "snapshot",
      list: { bots: [thomas, arthur], broken: [] },
    });
    expect(first.map((entry) => entry.id)).toEqual(["arthur", "thomas"]);

    const renamed = applyBotEvent(first, {
      type: "upserted",
      bot: bot("arthur", "2026-12-10T09:00:00.000Z", "Art"),
    });
    expect(renamed.map((entry) => entry.name)).toEqual(["Art", "thomas"]);

    const added = applyBotEvent(renamed, {
      type: "upserted",
      bot: bot("camille", "2026-12-10T08:00:00.000Z"),
    });
    expect(added.map((entry) => entry.id)).toEqual(["camille", "arthur", "thomas"]);

    const removed = applyBotEvent(added, { type: "removed", id: arthur.id });
    expect(removed.map((entry) => entry.id)).toEqual(["camille", "thomas"]);
  });
});

describe("bot layout", () => {
  const id = (value: string) => decodeBotId(value);
  const group = (value: string, botIds: string[]) => ({
    id: BotGroupId.make(value),
    name: value,
    botIds: botIds.map(id),
  });
  const bots = ["a", "b", "c"].map((name, index) => bot(name, `2026-12-10T0${index}:00:00.000Z`));

  it("names every bot once and drops the ones that are gone", () => {
    const layout = completeBotLayout(bots, {
      ungrouped: [id("gone"), id("c")],
      groups: [group("g", ["a", "c"])],
    });
    expect(layout).toEqual({ ungrouped: [id("b")], groups: [group("g", ["a", "c"])] });
  });

  it("moves a bot between groups and back out", () => {
    const start = completeBotLayout(bots, { ungrouped: [], groups: [group("g", [])] });
    const into = moveBotInLayout(start, id("c"), BotGroupId.make("g"), 0);
    expect(into).toEqual({ ungrouped: [id("a"), id("b")], groups: [group("g", ["c"])] });
    expect(moveBotInLayout(into, id("c"), null, 1).ungrouped).toEqual([id("a"), id("c"), id("b")]);
  });

  it("keeps the bots of a removed group", () => {
    const layout = removeBotGroup(
      { ungrouped: [id("a")], groups: [group("g", ["b", "c"])] },
      BotGroupId.make("g"),
    );
    expect(layout).toEqual({ ungrouped: [id("a"), id("b"), id("c")], groups: [] });
  });
});

describe("botLayoutStatus", () => {
  const layout = { ungrouped: [], groups: [] };
  const unknownTag = Cause.die("Unknown request tag: bots.layoutSubscribe");

  it("is loading before any answer", () => {
    expect(botLayoutStatus(AsyncResult.initial())).toBe("loading");
  });

  it("is ready with a layout", () => {
    expect(botLayoutStatus(AsyncResult.success(layout))).toBe("ready");
  });

  it("is unsupported when the first subscription dies on an unknown request tag", () => {
    expect(botLayoutStatus(AsyncResult.failure(unknownTag))).toBe("unsupported");
  });

  it("is failed for any other first failure", () => {
    expect(botLayoutStatus(AsyncResult.failure(Cause.fail("boom")))).toBe("failed");
  });

  it("stays ready when it fails after a layout arrived", () => {
    expect(
      botLayoutStatus(
        AsyncResult.failureWithPrevious(unknownTag, {
          previous: Option.some(AsyncResult.success(layout)),
        }),
      ),
    ).toBe("ready");
  });
});
