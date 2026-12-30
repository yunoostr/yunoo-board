import {
  type AutomationId,
  type BotGroupId,
  BotId,
  type BotLayout,
  EnvironmentId,
  ProjectId,
  SpaceId,
  type SpaceList,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botListsOfSpaces,
  isInOpenSpace,
  isServerInOpenSpace,
  projectsInOpenSpace,
  spaceRefOfBot,
  spaceRefOfThread,
  spaceRefsOfAutomation,
  spaceRefsOfAutomationItem,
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
    const gone = { environmentId: EnvironmentId.make("gone"), spaceId: home };
    expect(spaceView(servers, gone).open).toBeNull();
  });
});

describe("what the open space shows", () => {
  const view = spaceView(servers, inShop);

  it("shows its own, never the same id of another server", () => {
    expect(isInOpenSpace(view, spaceRefOfBot(view, mac, paul))).toBe(true);
    expect(isInOpenSpace(view, spaceRefOfBot(view, mac, ines))).toBe(false);
    expect(isInOpenSpace(view, { environmentId: vps, spaceId: shop })).toBe(false);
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
