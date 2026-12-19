import { BotGroupId, BotId, EnvironmentId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { layoutWithNewBot, resolveCreationEnvironmentId } from "./new-bot.logic";

const env = (id: string, canCreate = true) => ({
  environmentId: EnvironmentId.make(id),
  label: id,
  canCreate,
});

describe("resolveCreationEnvironmentId", () => {
  const options = [env("a", false), env("b"), env("c")];

  it("keeps the choice while it allows bots", () => {
    expect(resolveCreationEnvironmentId(options, EnvironmentId.make("c"), null)).toBe("c");
  });

  it("falls back to the environment the Bots tab shows, then to the first that allows bots", () => {
    expect(
      resolveCreationEnvironmentId(options, EnvironmentId.make("a"), EnvironmentId.make("c")),
    ).toBe("c");
    expect(resolveCreationEnvironmentId(options, EnvironmentId.make("a"), null)).toBe("b");
  });

  it("is null when no environment allows bots", () => {
    expect(resolveCreationEnvironmentId([env("a", false)], null, null)).toBeNull();
    expect(resolveCreationEnvironmentId([], null, null)).toBeNull();
  });
});

describe("layoutWithNewBot", () => {
  const [one, two, three, fresh] = [
    BotId.make("one"),
    BotId.make("two"),
    BotId.make("three"),
    BotId.make("fresh"),
  ] as const;
  const design = BotGroupId.make("design");
  const layout = {
    ungrouped: [one],
    groups: [{ id: design, name: "Design", botIds: [two, three] }],
  };

  it("puts the bot last in its group", () => {
    expect(
      layoutWithNewBot([{ id: one }, { id: two }, { id: three }], layout, fresh, design),
    ).toEqual({
      ungrouped: [one],
      groups: [{ id: design, name: "Design", botIds: [two, three, fresh] }],
    });
  });

  it("puts the bot last of the ungrouped without a group, and keeps bots the layout missed", () => {
    const stray = BotId.make("stray");
    expect(
      layoutWithNewBot(
        [{ id: one }, { id: two }, { id: three }, { id: stray }, { id: fresh }],
        layout,
        fresh,
        null,
      ),
    ).toEqual({
      ungrouped: [one, stray, fresh],
      groups: [{ id: design, name: "Design", botIds: [two, three] }],
    });
  });
});
