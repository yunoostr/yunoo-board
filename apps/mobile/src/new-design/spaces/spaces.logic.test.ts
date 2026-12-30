import { spaceView } from "@yunoo/client-runtime/state/open-space";
import { shownSpaces } from "@yunoo/client-runtime/state/spaces";
import {
  BotGroupId,
  BotId,
  EnvironmentId,
  SPACE_COLORS,
  SpaceId,
  type SpaceList,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { BotDirectory, DirectoryBot } from "../../state/bot-directory.logic";
import {
  botsByMachine,
  directoryOfSpaces,
  machinesToName,
  movedSpaceIds,
  spaceLabel,
  spaceNameProblem,
} from "./spaces.logic";

const laptop = EnvironmentId.make("laptop");
const studio = EnvironmentId.make("studio");
const pottery = SpaceId.make("pottery");
const books = SpaceId.make("books");
const at = "2026-01-01T00:00:00.000Z";
const space = (id: SpaceId, name: string, isDefault = false): SpaceList["spaces"][number] => ({
  id,
  name,
  color: SPACE_COLORS[0],
  icon: null,
  isDefault,
  createdAt: at,
  updatedAt: at,
});
const list: SpaceList = {
  spaces: [space(pottery, "Pottery", true), space(books, "Books")],
  bots: [{ botId: BotId.make("nour"), spaceId: books }],
};
const servers = new Map([
  [laptop, shownSpaces(list, "Laptop")],
  [studio, shownSpaces(null, "Studio")],
]);
const view = (spaceId: SpaceId | null) =>
  spaceView(servers, spaceId === null ? null : { environmentId: laptop, spaceId });
const [first, second, third] = view(null).spaces;

describe("movedSpaceIds", () => {
  it("swaps a space with its neighbour, on its own machine only", () => {
    expect(movedSpaceIds(view(null).spaces, second!, -1)).toEqual([books, pottery]);
    expect(movedSpaceIds(view(null).spaces, first!, 1)).toEqual([books, pottery]);
  });

  it("has nowhere to go past the ends", () => {
    expect(movedSpaceIds(view(null).spaces, first!, -1)).toBeNull();
    expect(movedSpaceIds(view(null).spaces, second!, 1)).toBeNull();
    expect(movedSpaceIds(view(null).spaces, third!, -1)).toBeNull();
  });
});

describe("spaceNameProblem", () => {
  it("asks for a name, except of the default space, and refuses one that is taken", () => {
    expect(spaceNameProblem("", [first!], false)).toBe("missing");
    expect(spaceNameProblem("", [first!], true)).toBeNull();
    expect(spaceNameProblem("POTTERY", [first!], false)).toBe("taken");
    expect(spaceNameProblem("Garden", [first!], false)).toBeNull();
  });
});

describe("machinesToName", () => {
  const labels = new Map([
    [laptop, "Laptop"],
    [studio, "Studio"],
  ]);

  it("names every machine of a space, but not one the space is named after", () => {
    expect(machinesToName(view(null), first!, labels)).toEqual(["Laptop"]);
    expect(machinesToName(view(null), { ...first!, parts: [laptop, studio] }, labels)).toEqual([
      "Laptop",
      "Studio",
    ]);
    expect(machinesToName(view(null), third!, labels)).toEqual([]);
  });

  it("names none while there is one machine", () => {
    const alone = spaceView(new Map([[laptop, shownSpaces(list, "Laptop")]]), null);
    expect(machinesToName(alone, first!, labels)).toEqual([]);
  });
});

it("sends each machine only its own bots, even when two have the same id", () => {
  const nour = BotId.make("nour");
  const chosen = [
    { environmentId: studio, id: nour },
    { environmentId: laptop, id: nour },
  ];
  expect([...botsByMachine([laptop, studio], chosen, [])]).toEqual([
    [laptop, [nour]],
    [studio, [nour]],
  ]);
  expect([...botsByMachine([laptop, studio], chosen, [chosen[1]!])]).toEqual([[studio, [nour]]]);
});

it("says the space of a result only when there are several", () => {
  const inBooks = { environmentId: laptop, spaceId: books };
  const labels = new Map([[laptop, "Laptop"]]);
  expect(spaceLabel(view(null), inBooks, labels)).toBe("Books");
  expect(spaceLabel({ ...view(null), spaces: [second!] }, inBooks, labels)).toBeNull();
  const twins = [second!, { ...second!, id: SpaceId.make("twin"), parts: [studio] }];
  expect(spaceLabel({ ...view(null), spaces: twins }, inBooks, labels)).toBe("Books · Laptop");
});

describe("directoryOfSpaces", () => {
  const bot = (id: string) =>
    ({ environmentId: laptop, bot: { id: BotId.make(id) } }) as DirectoryBot;
  const directory: BotDirectory = {
    blocks: [
      {
        environmentId: laptop,
        label: "Laptop",
        offline: false,
        ungrouped: [bot("colette")],
        groups: [{ id: BotGroupId.make("site"), name: "Site", bots: [bot("felix"), bot("nour")] }],
      },
    ],
    showEnvironment: false,
    loading: false,
    silent: [],
  };
  const shown = (of: SpaceId | null) =>
    directoryOfSpaces(view(of), directory).blocks.map((block) => ({
      ungrouped: block.ungrouped.map((entry) => entry.bot.id),
      groups: block.groups.map((group) => [group.name, ...group.bots.map((entry) => entry.bot.id)]),
    }));

  it("shows the bots of the open space, with its own groups", () => {
    expect(shown(pottery)).toEqual([{ ungrouped: ["colette"], groups: [["Site", "felix"]] }]);
  });

  it("shows a bot moved from another space's group outside any group", () => {
    expect(shown(books)).toEqual([{ ungrouped: ["nour"], groups: [] }]);
  });

  it("shows one block per space when all of them are open", () => {
    expect(shown(null)).toHaveLength(2);
  });

  it("joins the bots of a space that two machines hold, one of them away", () => {
    const both = new Map([
      [laptop, shownSpaces(list, "Laptop")],
      [
        studio,
        shownSpaces(
          {
            spaces: [space(SpaceId.make("studio"), "Studio", true), space(books, "Books")],
            bots: [{ botId: BotId.make("iris"), spaceId: books }],
          },
          "Studio",
        ),
      ],
    ]);
    const iris = {
      environmentId: studio,
      offline: true,
      bot: { id: BotId.make("iris") },
    } as DirectoryBot;
    const { blocks } = directoryOfSpaces(
      spaceView(both, { environmentId: laptop, spaceId: books }),
      {
        ...directory,
        blocks: [
          ...directory.blocks,
          { environmentId: studio, label: "Studio", offline: true, ungrouped: [iris], groups: [] },
        ],
      },
    );
    expect(blocks.map((block) => [block.label, block.ungrouped.map(({ bot }) => bot.id)])).toEqual([
      ["Laptop", ["nour"]],
      ["Studio", ["iris"]],
    ]);
    expect(blocks[1]!.ungrouped[0]).toBe(iris);
  });
});
