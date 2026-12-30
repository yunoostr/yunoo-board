import { type BotLayout, BotGroupId, BotId, EnvironmentId, SpaceId } from "@yunoo/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  afterCreationTry,
  afterEnvironmentChoice,
  type BotCreationDeps,
  createAndPlaceBot,
  creationNotice,
  type EnvironmentBotsSnapshot,
  layoutWithNewBot,
  newBotCreationMemory,
  type NewBotRequest,
  NO_CREATION_TRIES,
  resolveCreationEnvironmentId,
} from "./new-bot.logic";

const atelier = EnvironmentId.make("atelier");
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

const one = BotId.make("one");
const two = BotId.make("two");
const three = BotId.make("three");
const fresh = BotId.make("fresh");
const design = BotGroupId.make("design");
const layout: BotLayout = {
  ungrouped: [one],
  groups: [{ id: design, name: "Design", botIds: [two, three] }],
};
const listed = (...ids: ReadonlyArray<BotId>) => ids.map((id) => ({ id }));

describe("layoutWithNewBot", () => {
  it("puts the bot last in its group", () => {
    expect(layoutWithNewBot(listed(one, two, three), layout, fresh, design)).toEqual({
      ungrouped: [one],
      groups: [{ id: design, name: "Design", botIds: [two, three, fresh] }],
    });
  });

  it("puts the bot last of the ungrouped without a group, after a listed bot the layout missed", () => {
    const stray = BotId.make("stray");
    expect(layoutWithNewBot(listed(one, two, three, stray, fresh), layout, fresh, null)).toEqual({
      ungrouped: [one, stray, fresh],
      groups: [{ id: design, name: "Design", botIds: [two, three] }],
    });
  });

  it("keeps every bot the layout names when the list is empty", () => {
    expect(layoutWithNewBot([], layout, fresh, design)).toEqual({
      ungrouped: [one],
      groups: [{ id: design, name: "Design", botIds: [two, three, fresh] }],
    });
  });

  it("does not remove a bot the layout names and the list lacks", () => {
    expect(layoutWithNewBot(listed(one), layout, fresh, design).groups[0]?.botIds).toEqual([
      two,
      three,
      fresh,
    ]);
  });
});

const request: NewBotRequest = {
  environmentId: atelier,
  name: "Léa",
  role: "Tests et QA",
  picture: { kind: "yunoo", color: "#8b5cf6", accessory: "magnifier" },
  group: { id: design, name: "Design" },
};
const named = (id: BotId, name: string) => ({ id, name });

function setup(
  input: {
    readonly snapshot?: () => EnvironmentBotsSnapshot;
    readonly create?: BotCreationDeps["create"];
    readonly saveLayout?: BotCreationDeps["saveLayout"];
  } = {},
) {
  const create = vi.fn<BotCreationDeps["create"]>(
    input.create ?? (() => Promise.resolve({ status: "ok", id: fresh })),
  );
  const saveLayout = vi.fn<BotCreationDeps["saveLayout"]>(
    input.saveLayout ?? (() => Promise.resolve(true)),
  );
  const deps: BotCreationDeps = {
    create,
    saveLayout,
    read: input.snapshot ?? (() => ({ bots: [named(one, "Hugo")], layout })),
  };
  return { create, saveLayout, deps, memory: newBotCreationMemory() };
}

describe("createAndPlaceBot", () => {
  it("creates the bot and ranks it last in its group", async () => {
    const { deps, memory, create, saveLayout } = setup();
    expect(await createAndPlaceBot(deps, memory, request)).toEqual({ status: "created" });
    expect(create).toHaveBeenCalledWith(atelier, {
      name: "Léa",
      role: "Tests et QA",
      picture: request.picture,
    });
    expect(saveLayout).toHaveBeenCalledWith(atelier, {
      ungrouped: [one],
      groups: [{ id: design, name: "Design", botIds: [two, three, fresh] }],
    });
  });

  it("makes the bot in the space it was given", async () => {
    const { deps, memory, create } = setup();
    const spaceId = SpaceId.make("pottery");
    await createAndPlaceBot(deps, memory, { ...request, spaceId });
    expect(create).toHaveBeenCalledWith(atelier, expect.objectContaining({ spaceId }));
  });

  it("writes no layout without a group", async () => {
    const { deps, memory, saveLayout } = setup();
    expect(await createAndPlaceBot(deps, memory, { ...request, group: null })).toEqual({
      status: "created",
    });
    expect(saveLayout).not.toHaveBeenCalled();
  });

  it("tells a refusal, which created nothing, from a lost answer", async () => {
    const { deps, memory, saveLayout } = setup({
      create: () => Promise.resolve({ status: "failed", refused: true }),
    });
    expect(await createAndPlaceBot(deps, memory, request)).toEqual({
      status: "failed",
      refused: true,
    });
    expect(memory.failed).toBeNull();
    expect(saveLayout).not.toHaveBeenCalled();
  });

  it("keeps the bot and says so when the layout is refused", async () => {
    const { deps, memory } = setup({ saveLayout: () => Promise.resolve(false) });
    expect(await createAndPlaceBot(deps, memory, request)).toEqual({
      status: "unplaced",
      groupName: "Design",
    });
  });

  it("writes nothing when the layout has not arrived", async () => {
    const { deps, memory, create, saveLayout } = setup({
      snapshot: () => ({ bots: [named(one, "Hugo")], layout: null }),
    });
    expect(await createAndPlaceBot(deps, memory, request)).toEqual({
      status: "unplaced",
      groupName: "Design",
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(saveLayout).not.toHaveBeenCalled();
  });

  it("writes nothing when the list has not arrived, which would drop every other bot", async () => {
    const { deps, memory, saveLayout } = setup({ snapshot: () => ({ bots: null, layout }) });
    expect(await createAndPlaceBot(deps, memory, request)).toEqual({
      status: "unplaced",
      groupName: "Design",
    });
    expect(saveLayout).not.toHaveBeenCalled();
  });

  it("ranks against the layout it reads after the create, not the one it saw before", async () => {
    let current: EnvironmentBotsSnapshot = { bots: [named(one, "Hugo")], layout };
    const moved: BotLayout = {
      ungrouped: [],
      groups: [{ id: design, name: "Design", botIds: [three, two, one] }],
    };
    const { deps, memory, saveLayout } = setup({
      snapshot: () => current,
      create: () => {
        current = { bots: [named(one, "Hugo")], layout: moved };
        return Promise.resolve({ status: "ok", id: fresh });
      },
    });
    await createAndPlaceBot(deps, memory, request);
    expect(saveLayout).toHaveBeenCalledWith(atelier, {
      ungrouped: [],
      groups: [{ id: design, name: "Design", botIds: [three, two, one, fresh] }],
    });
  });

  it("creates one bot for two presses made while it runs", async () => {
    let release: () => void = () => undefined;
    const { deps, memory, create } = setup({
      create: () =>
        new Promise((resolve) => {
          release = () => resolve({ status: "ok", id: fresh });
        }),
    });
    const first = createAndPlaceBot(deps, memory, request);
    const second = createAndPlaceBot(deps, memory, request);
    release();
    expect(await first).toEqual({ status: "created" });
    expect(await second).toEqual({ status: "created" });
    expect(create).toHaveBeenCalledTimes(1);
  });

  describe("after a create without an answer", () => {
    const failing = (): Promise<{ status: "failed"; refused: boolean }> =>
      Promise.resolve({ status: "failed", refused: false });

    it("does not create a second bot when the first one reached the server", async () => {
      let current: EnvironmentBotsSnapshot = { bots: [named(one, "Hugo")], layout };
      const { deps, memory, create, saveLayout } = setup({
        snapshot: () => current,
        create: failing,
      });
      await createAndPlaceBot(deps, memory, request);
      current = { bots: [named(one, "Hugo"), named(fresh, "Léa")], layout };
      expect(await createAndPlaceBot(deps, memory, request)).toEqual({ status: "created" });
      expect(create).toHaveBeenCalledTimes(1);
      expect(saveLayout).toHaveBeenCalledWith(atelier, {
        ungrouped: [one],
        groups: [{ id: design, name: "Design", botIds: [two, three, fresh] }],
      });
    });

    it("tries again when no bot of that name appeared", async () => {
      const { deps, memory, create } = setup({ create: failing });
      await createAndPlaceBot(deps, memory, request);
      await createAndPlaceBot(deps, memory, request);
      expect(create).toHaveBeenCalledTimes(2);
    });

    it("does not take a bot that already had the name for the failed try's", async () => {
      const { deps, memory, create } = setup({
        snapshot: () => ({ bots: [named(two, "Léa")], layout }),
        create: failing,
      });
      await createAndPlaceBot(deps, memory, request);
      await createAndPlaceBot(deps, memory, request);
      expect(create).toHaveBeenCalledTimes(2);
    });

    it("forgets the failure once another name is tried", async () => {
      let current: EnvironmentBotsSnapshot = { bots: [], layout };
      const { deps, memory, create } = setup({ snapshot: () => current, create: failing });
      await createAndPlaceBot(deps, memory, request);
      current = { bots: [named(fresh, "Léa")], layout };
      await createAndPlaceBot(deps, memory, { ...request, name: "Camille" });
      expect(create).toHaveBeenCalledTimes(2);
    });
  });
});

describe("what the screen says after a create without an answer", () => {
  const [a, b] = [env("a"), env("b")];
  const refused = { status: "failed", refused: true } as const;
  const lost = afterCreationTry(NO_CREATION_TRIES, a, { status: "failed", refused: false });

  it("stays on that environment until the person picks another", () => {
    expect(lost.pinnedId).toBe("a");
    expect(afterEnvironmentChoice(lost).pinnedId).toBeNull();
    expect(creationNotice(lost)).toEqual({ kind: "unanswered", labels: ["a"] });
  });

  it("still doubts it once another environment is picked, for Cancel as for a refusal", () => {
    const moved = afterEnvironmentChoice(lost);
    expect(moved.unanswered).toEqual([a]);
    expect(creationNotice(moved)).toEqual({ kind: "unanswered", labels: ["a"] });
    expect(creationNotice(afterCreationTry(moved, b, refused))).toEqual({
      kind: "refused-after-unanswered",
      labels: ["a"],
    });
  });

  it("still doubts it when the person comes back to it and is refused", () => {
    const elsewhere = afterCreationTry(afterEnvironmentChoice(lost), b, refused);
    const back = afterCreationTry(afterEnvironmentChoice(elsewhere), a, refused);
    expect(back.unanswered).toEqual([a]);
    expect(creationNotice(back)).toEqual({ kind: "refused-after-unanswered", labels: ["a"] });
  });

  it("names each environment once", () => {
    const failed = { status: "failed", refused: false } as const;
    const both = afterCreationTry(afterCreationTry(lost, a, failed), b, failed);
    expect(creationNotice(both)).toEqual({ kind: "unanswered", labels: ["a", "b"] });
  });

  it("says that nothing was created when every try was refused", () => {
    const tries = afterCreationTry(NO_CREATION_TRIES, a, refused);
    expect(creationNotice(tries)).toEqual({ kind: "refused" });
    expect(creationNotice(afterEnvironmentChoice(tries))).toBeNull();
  });
});
