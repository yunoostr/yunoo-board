import {
  type AutomationId,
  type BotGroupId,
  BotId,
  type BotLayout,
  EnvironmentId,
  ProjectId,
  type Space,
  SpaceId,
  SpaceImage,
  type SpaceList,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botListsOfSpaces,
  isDraftInOpenSpace,
  isInOpenSpace,
  isServerInOpenSpace,
  projectsInOpenSpace,
  spaceOfNewBot,
  spaceRefOfBot,
  spaceRefOfThread,
  spaceRefsOfAutomation,
  spaceRefsOfAutomationItem,
  sameSpace,
  spaceToMakeIn,
  spaceView,
  wholeBotLayout,
} from "./openSpace.ts";
import { shownSpaces } from "./spaces.ts";

const mac = EnvironmentId.make("mac");
const vps = EnvironmentId.make("vps");
const home = SpaceId.make("home");
const shop = SpaceId.make("shop");
const ines = BotId.make("ines");
const paul = BotId.make("paul");
const nour = BotId.make("nour");

const space = (id: SpaceId, name: string | null, isDefault = false) => ({
  id,
  name,
  color: "#c8643c",
  icon: null,
  isDefault,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
});
const list: SpaceList = {
  spaces: [space(home, null, true), space(shop, "Bookshop")],
  bots: [{ botId: paul, spaceId: shop }],
};
const servers = new Map([
  [mac, shownSpaces(list, "Mac")],
  [vps, shownSpaces(null, "Server")],
]);
const inShop = { environmentId: mac, spaceId: shop };
const inHome = { environmentId: mac, spaceId: home };
const none = () => null;

describe("the open space", () => {
  it("is the chosen one, in the list of every server", () => {
    const view = spaceView(servers, inShop);
    expect(view.spaces.map((entry) => entry.name)).toEqual(["Mac", "Bookshop", "Server"]);
    expect(view.open?.name).toBe("Bookshop");
  });

  it("shows everything without a choice, and while there is only one", () => {
    expect(spaceView(servers, null).open).toBeNull();
    const single = new Map([[vps, shownSpaces(null, "Server")]]);
    const only = { environmentId: vps, spaceId: SpaceId.make("default") };
    expect(spaceView(single, only).open).toBeNull();
  });

  it("gives way to the default one once deleted, and to everything once its server is gone", () => {
    const deleted = { environmentId: mac, spaceId: SpaceId.make("deleted") };
    expect(spaceView(servers, deleted).open?.id).toBe(home);
    const gone = { environmentId: EnvironmentId.make("gone"), spaceId: SpaceId.make("garden") };
    expect(spaceView(servers, gone).open).toBeNull();
  });
});

describe("what the open space shows", () => {
  const view = spaceView(servers, inShop);

  it("shows its own, on whichever server", () => {
    expect(isInOpenSpace(view, spaceRefOfBot(view, mac, paul))).toBe(true);
    expect(isInOpenSpace(view, spaceRefOfBot(view, mac, ines))).toBe(false);
    expect(isDraftInOpenSpace(view, mac, paul)).toBe(true);
    expect(isDraftInOpenSpace(view, mac, ines)).toBe(false);
    expect(isDraftInOpenSpace(view, mac, undefined)).toBe(true);
    expect(isInOpenSpace(view, { environmentId: vps, spaceId: shop })).toBe(true);
    expect(isInOpenSpace(view, { environmentId: vps, spaceId: home })).toBe(false);
    expect(isInOpenSpace(view, null)).toBe(false);
    expect(isInOpenSpace(spaceView(servers, null), null)).toBe(true);
  });

  it("shows an automation with bots of two spaces in both", () => {
    const refs = spaceRefsOfAutomation(view, mac, { bots: [ines, paul] });
    expect(refs).toEqual([inHome, inShop]);
    expect(isInOpenSpace(view, refs)).toBe(true);
    expect(isInOpenSpace(spaceView(servers, inHome), refs)).toBe(true);
  });

  it("puts a subagent's thread where the thread that started it is", () => {
    const parent = { environmentId: mac, source: { botId: paul } };
    const child = { environmentId: mac, source: {} };
    expect(spaceRefOfThread(view, child, () => parent)).toEqual(inShop);
    expect(spaceRefOfThread(view, child, none)).toEqual(inHome);
    // A thread that names itself as its parent does not hang the app.
    expect(spaceRefOfThread(view, child, () => child)).toEqual(inHome);
  });
});

describe("the projects of the open space", () => {
  const project = (id: string, environmentId = mac) => ({
    environmentId,
    projectId: ProjectId.make(id),
  });
  const bots = [
    { environmentId: mac, bot: { id: ines, projects: [ProjectId.make("site")] } },
    {
      environmentId: mac,
      bot: { id: paul, projects: ["site", "books"].map((id) => ProjectId.make(id)) },
    },
  ];
  const threads = [{ ...project("cellar"), source: { spaceId: shop } }];
  const inSpace = (chosen: typeof inShop | null) =>
    projectsInOpenSpace(spaceView(servers, chosen), bots, threads, none);

  it("are those of its bots and threads: one that two spaces use is in both", () => {
    const names = ["site", "books", "cellar"];
    expect(names.map((id) => inSpace(inShop)(project(id)))).toEqual([true, true, true]);
    expect(names.map((id) => inSpace(inHome)(project(id)))).toEqual([true, false, false]);
  });

  it("puts one that nobody uses in the default space, and shows all of them under All", () => {
    expect(inSpace(inHome)(project("new"))).toBe(true);
    expect(inSpace(inShop)(project("new"))).toBe(false);
    expect(inSpace(inHome)(project("new", vps))).toBe(false);
    expect(inSpace(null)(project("new", vps))).toBe(true);
  });
});

describe("what waits in the open space", () => {
  const view = spaceView(servers, inShop);
  const automations = [
    { environmentId: mac, automation: { id: "a" as AutomationId, name: "Orders", bots: [paul] } },
    { environmentId: mac, automation: { id: "b" as AutomationId, name: "Letters", bots: [ines] } },
  ];

  it("is where its automation is, or in every space of those that one trouble stops", () => {
    const refs = (item: Parameters<typeof spaceRefsOfAutomationItem>[2]) =>
      spaceRefsOfAutomationItem(view, mac, item, automations);
    expect(refs({ automationId: "a" as AutomationId })).toEqual([inShop]);
    expect(refs({ automationId: "a" as AutomationId, automations: ["Orders", "Letters"] })).toEqual(
      [inShop, inHome],
    );
    expect(refs({ automationId: "gone" as AutomationId })).toEqual([inHome]);
  });

  it("is on the server of the open space for what a server says of itself", () => {
    expect(isServerInOpenSpace(view, mac)).toBe(true);
    expect(isServerInOpenSpace(view, vps)).toBe(false);
    expect(isServerInOpenSpace(spaceView(servers, null), vps)).toBe(true);
    const shared = new Map([
      [mac, shownSpaces(list, "Mac")],
      [vps, shownSpaces(list, "Server")],
    ]);
    expect(isServerInOpenSpace(spaceView(shared, inShop), vps)).toBe(true);
  });
});

describe("the space of what is made without a bot", () => {
  it("is the open one on its server, unless it is the default one", () => {
    expect(spaceToMakeIn(spaceView(servers, inShop), mac)).toBe(shop);
    expect(spaceToMakeIn(spaceView(servers, inShop), vps)).toBeUndefined();
    expect(spaceToMakeIn(spaceView(servers, inHome), mac)).toBeUndefined();
    expect(spaceToMakeIn(spaceView(servers, null), mac)).toBeUndefined();
  });
});

describe("the bots of the spaces", () => {
  const team = "team" as BotGroupId;
  const layout: BotLayout = {
    ungrouped: [ines],
    groups: [{ id: team, name: "Team", botIds: [paul, nour] }],
  };
  const lists = [{ environmentId: mac, layout }];

  it("lists one space, or each under All", () => {
    const [only, ...rest] = botListsOfSpaces(spaceView(servers, inShop), lists);
    expect(rest).toEqual([]);
    expect(only?.layout).toEqual({ ungrouped: [paul], groups: [] });
    const all = botListsOfSpaces(spaceView(servers, null), lists);
    expect(all.map((entry) => entry.space.id)).toEqual([home, shop]);
    expect(all[0]?.layout.groups.map((group) => group.botIds)).toEqual([[nour]]);
  });

  it("saves one space's order without losing another's", () => {
    const [ofHome] = botListsOfSpaces(spaceView(servers, inHome), lists);
    const saved = wholeBotLayout(ofHome!, {
      ...ofHome!.layout,
      ungrouped: [],
      groups: [{ id: team, name: "Team", botIds: [nour, ines] }],
    });
    expect(
      [...saved.ungrouped, ...saved.groups.flatMap((group) => group.botIds)].toSorted(),
    ).toEqual([ines, nour, paul].toSorted());
  });

  it("gives a bot its place back once moved, the others arranged, and the move undone", () => {
    const [ofHome] = botListsOfSpaces(spaceView(servers, inHome), lists);
    const saved = wholeBotLayout(ofHome!, {
      ungrouped: [],
      groups: [{ id: team, name: "Team", botIds: [nour, ines] }],
    });
    const undone = new Map([[mac, shownSpaces({ ...list, bots: [] }, "Mac")]]);
    const [after] = botListsOfSpaces(spaceView(undone, inHome), [
      { environmentId: mac, layout: saved },
    ]);
    expect(after?.layout).toMatchObject({
      ungrouped: [],
      groups: [{ id: team, botIds: [paul, nour, ines] }],
    });
  });

  it("leaves the order as it is on a server with one space", () => {
    const [only] = botListsOfSpaces(spaceView(servers, null), [{ environmentId: vps, layout }]);
    expect(only?.layout).toBe(layout);
    expect(wholeBotLayout(only!, layout)).toBe(layout);
  });
});

describe("spaceOfNewBot", () => {
  const born = (...args: Parameters<typeof spaceOfNewBot>) => spaceOfNewBot(...args)?.space.id;

  it("is the chosen space, else the open one, else the default one of its server", () => {
    const view = spaceView(servers, inShop);
    expect(born(view, mac, null)).toBe(shop);
    expect(born(view, mac, home)).toBe(home);
    expect(born(view, mac, SpaceId.make("deleted"))).toBe(shop);
    expect(born(spaceView(servers, null), mac, null)).toBe(home);
  });

  it("is not said on a server that has only one space", () => {
    const view = spaceView(servers, inShop);
    expect(spaceOfNewBot(view, vps, null)).toBeNull();
    expect(spaceOfNewBot(view, null, null)).toBeNull();
  });
});

describe("several servers", () => {
  const at = (day: number) => `2026-12-${String(day).padStart(2, "0")}T00:00:00.000Z`;
  const garden = SpaceId.make("garden");
  const lea = BotId.make("lea");
  const vpsList: SpaceList = {
    spaces: [
      { ...space(garden, null, true), createdAt: at(12) },
      { ...space(shop, "Books"), color: "#3f6f8f", updatedAt: at(20) },
    ],
    bots: [{ botId: lea, spaceId: shop }],
  };
  const both = [
    [vps, shownSpaces(vpsList, "Server")],
    [mac, shownSpaces(list, "Mac")],
  ] as const;

  it("shows a space of two servers once, as its latest version, in the same order everywhere", () => {
    for (const entries of [both, both.toReversed()]) {
      const { spaces } = spaceView(new Map(entries), null);
      expect(spaces.map(({ name, parts }) => [name, parts])).toEqual([
        ["Mac", [mac]],
        ["Books", [mac, vps]],
        ["Server", [vps]],
      ]);
      expect(spaces[1]).toMatchObject({ color: "#3f6f8f", environmentId: mac });
    }
  });

  it("shows what each server that holds the open space says of itself", () => {
    const opened = spaceView(new Map(both), { environmentId: mac, spaceId: shop });
    expect([mac, vps].map((id) => isServerInOpenSpace(opened, id))).toEqual([true, true]);
  });

  it("shows the last picture given, from a server that has it", () => {
    const image = SpaceImage.make(`${"a".repeat(64)}.webp`);
    const given = (day: number) => ({ image, imageUpdatedAt: at(day) });
    const takenAway = (day: number) => ({ imageUpdatedAt: at(day) });
    const shopOf = (ofMac: Partial<Space>, ofVps: Partial<Space>) => {
      const withShop = (name: string, picture: Partial<Space>) =>
        shownSpaces(
          {
            spaces: [
              { ...space(SpaceId.make(name), null, true), createdAt: at(name === "Mac" ? 1 : 2) },
              { ...space(shop, "Shop"), updatedAt: at(name === "Mac" ? 10 : 20), ...picture },
            ],
            bots: [],
          },
          name,
        );
      const servers = new Map([
        [mac, withShop("Mac", ofMac)],
        [vps, withShop("Server", ofVps)],
      ]);
      const found = spaceView(servers, null).spaces.find(({ id }) => id === shop);
      return [found?.image, found?.imageAt];
    };
    expect(shopOf({}, given(20))).toEqual([image, vps]);
    // Renamed since on a server that does not have it yet.
    expect(shopOf(given(10), {})).toEqual([image, mac]);
    // Taken away since on the other.
    expect(shopOf(given(10), takenAway(20))).toEqual([undefined, undefined]);
    expect(shopOf(given(10), takenAway(9))).toEqual([image, mac]);
  });

  it("knows a space that only waits for a server to be back to be gone", () => {
    const leavingOnceDeleted = (deletedAt: string) => {
      const without = { ...list, spaces: list.spaces.filter(({ id }) => id !== shop) };
      const ofMac = shownSpaces({ ...without, deleted: [{ id: shop, deletedAt }] }, "Mac");
      const { spaces } = spaceView(new Map([[mac, ofMac], both[0]]), null);
      return spaces.map(({ name, isLeaving }) => [name, isLeaving]);
    };
    expect(leavingOnceDeleted(at(21))).toContainEqual(["Books", true]);
    // Changed since where it still is: it stays.
    expect(leavingOnceDeleted(at(19))).toContainEqual(["Books", undefined]);
  });

  it("changes nothing of the spaces there are when a server is added, or taken away", () => {
    const before = spaceView(new Map([both[1]]), null).spaces;
    const alone = shownSpaces({ spaces: vpsList.spaces.slice(0, 1), bots: [] }, "Server");
    const after = spaceView(new Map([[vps, alone], both[1]]), inShop);
    expect(after.spaces.slice(0, -1)).toEqual(before);
    expect(after.spaces.at(-1)?.name).toBe("Server");

    const left = spaceView(new Map([both[0]]), inShop);
    expect(isInOpenSpace(left, spaceRefOfBot(left, vps, lea))).toBe(true);
  });

  it("lists the bots of both under one space", () => {
    const view = spaceView(new Map(both), inShop);
    const lists = botListsOfSpaces(view, [
      { environmentId: vps, layout: { ungrouped: [lea], groups: [] } },
      { environmentId: mac, layout: { ungrouped: [ines, paul], groups: [] } },
    ]);
    expect(lists.map((entry) => [entry.environmentId, entry.layout.ungrouped])).toEqual([
      [mac, [paul]],
      [vps, [lea]],
    ]);
  });

  it("notes the open space on what is made on either server, but on none without a part", () => {
    const view = spaceView(new Map(both), inShop);
    expect([mac, vps].map((id) => spaceToMakeIn(view, id))).toEqual([shop, shop]);
    const ofServer = spaceView(new Map(both), { environmentId: vps, spaceId: garden });
    expect([mac, vps].map((id) => spaceToMakeIn(ofServer, id))).toEqual([undefined, undefined]);

    // The default space of one server is only one of many on the other.
    const joined = { ...vpsList, spaces: [vpsList.spaces[0]!, space(home, "Mac")] };
    const inJoined = spaceView(new Map([both[1], [vps, shownSpaces(joined, "Server")]]), inHome);
    expect([mac, vps].map((id) => spaceToMakeIn(inJoined, id))).toEqual([undefined, home]);
  });

  it("makes a bot in the open space on either server, under its latest name", () => {
    const view = spaceView(new Map(both), inShop);
    const born = [mac, vps].map((id) => spaceOfNewBot(view, id, null));
    expect(born.map((entry) => entry?.space.name)).toEqual(["Books", "Books"]);
    // Only the spaces the server holds.
    expect(born.map((entry) => entry?.spaces.map(({ name }) => name))).toEqual([
      ["Mac", "Books"],
      ["Books", "Server"],
    ]);
    // A space that is being deleted takes no new bot.
    const without = { ...list, spaces: list.spaces.filter(({ id }) => id !== shop) };
    const ofMac = shownSpaces({ ...without, deleted: [{ id: shop, deletedAt: at(21) }] }, "Mac");
    const leaving = spaceView(new Map([[mac, ofMac], both[0]]), inShop);
    expect(spaceOfNewBot(leaving, vps, shop)).toBeNull();
  });

  it("never takes the spaces of two servers that predate them for one", () => {
    const old = new Map([
      [mac, shownSpaces(null, "Mac")],
      [vps, shownSpaces(null, "Server")],
    ]);
    const spaces = spaceView(old, null).spaces;
    expect(spaces.map(({ name }) => name)).toEqual(["Mac", "Server"]);
    expect(
      sameSpace(spaceRefOfBot(spaceView(old, null), mac, ines), {
        environmentId: vps,
        spaceId: spaces[1]!.id,
      }),
    ).toBe(false);
  });
});
