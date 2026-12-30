import { type SpaceRef, spaceView } from "@yunoo/client-runtime/state/open-space";
import { shownSpaces } from "@yunoo/client-runtime/state/spaces";
import { type Bot, type BotId, EnvironmentId, SpaceId, type SpaceImage } from "@yunoo/contracts";
import { useLocation } from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";

const ENV = EnvironmentId.make("primary");
const HOME = SpaceId.make("home");
const SHOP = SpaceId.make("shop");
const VPS = EnvironmentId.make("vps");
const GARDEN = SpaceId.make("garden");
const inShop: SpaceRef = { environmentId: ENV, spaceId: SHOP };
const inHome: SpaceRef = { environmentId: ENV, spaceId: HOME };

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  menu: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
  editable: true,
  shop: true,
  vps: false,
  away: false,
  image: undefined as string | undefined,
  shared: false,
  /** Bookshop was changed on the VPS since. */
  behind: false,
}));

const bot = (id: string, name: string): Bot => ({
  id: id as BotId,
  name,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
});
const ines = bot("ines", "Inès");
const paul = bot("paul", "Paul");
const nour = bot("nour", "Nour");
const lea = bot("lea", "Léa");

const space = (id: SpaceId, name: string | null) => ({
  id,
  name,
  color: "#c8643c",
  icon: null,
  isDefault: name === null,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
});
const viewNow = (open: SpaceRef | null) =>
  spaceView(
    new Map([
      [
        ENV,
        shownSpaces(
          {
            spaces: [
              space(HOME, null),
              ...(mocks.shop
                ? [
                    {
                      ...space(SHOP, "Bookshop"),
                      ...(mocks.image === undefined
                        ? {}
                        : {
                            image: mocks.image as SpaceImage,
                            imageUpdatedAt: "2026-12-10T00:00:00.000Z",
                          }),
                    },
                  ]
                : []),
            ],
            bots: mocks.shop ? [{ botId: paul.id, spaceId: SHOP }] : [],
          },
          "Pottery",
        ),
      ],
      ...(mocks.vps
        ? [
            [
              VPS,
              shownSpaces(
                {
                  spaces: [
                    { ...space(GARDEN, null), createdAt: "2026-12-20T00:00:00.000Z" },
                    ...(mocks.shared
                      ? [
                          mocks.behind
                            ? {
                                ...space(SHOP, "Library"),
                                icon: "house",
                                updatedAt: "2026-12-21T00:00:00.000Z",
                              }
                            : space(SHOP, "Bookshop"),
                        ]
                      : []),
                  ],
                  bots: mocks.shared ? [{ botId: lea.id, spaceId: SHOP }] : [],
                },
                "Garden",
              ),
            ] as const,
          ]
        : []),
    ]),
    open,
  );

vi.mock(import("~/state/spaces"), async (importOriginal) => ({
  ...(await importOriginal()),
  useSpaceView: () => viewNow(useSpaceStore((state) => state.open)),
  readSpaceView: () => viewNow(useSpaceStore.getState().open),
  useEditableSpaceServers: () =>
    mocks.editable ? [ENV, ...(mocks.vps && !mocks.away ? [VPS] : [])] : [],
  useIsSpaceAway: () => (space: { parts: ReadonlyArray<string> }) =>
    mocks.away && space.parts.every((part) => part === VPS),
  useWaitingBySpace: () =>
    new Map([
      [spaceKey(inHome), 3],
      [spaceKey(inShop), 2],
    ]),
  useWaitingElsewhere: () => 2,
  whenSpaceListed: async () => undefined,
}));
vi.mock(import("~/state/assets"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const url = Atom.make<string | null>("data:image/gif;base64,R0lGODlhAQABAAAAACw=");
  return { ...(await importOriginal()), spaceImageUrlAtom: () => url };
});
vi.mock(import("~/state/bots"), async (importOriginal) => {
  const bots = () => ({
    entries: [
      ...[ines, paul, nour].map((entry) => ({ environmentId: ENV, bot: entry })),
      ...(mocks.vps ? [{ environmentId: VPS, bot: lea }] : []),
    ],
    lists: [
      {
        environmentId: ENV,
        layout: { ungrouped: [ines.id, paul.id, nour.id], groups: [] },
        live: true,
        away: false,
      },
      ...(mocks.vps
        ? [
            {
              environmentId: VPS,
              layout: { ungrouped: [lea.id], groups: [] },
              live: !mocks.away,
              away: mocks.away,
            },
          ]
        : []),
    ],
    waiting: [],
    unanswered: [],
    notes: [],
    nobody: false,
  });
  return {
    ...(await importOriginal()),
    useSidebarBots: bots,
    readSidebarBots: bots,
    useEnvironmentBots: () => ({ entries: bots().entries, loaded: true, answered: [ENV] }),
    useBotCreation: () => ({
      options: [{ environmentId: ENV, label: "This Mac", canCreate: true }],
      environmentId: ENV,
      environmentLabel: "This Mac",
      showChoice: false,
      showEnvironment: false,
    }),
    useSkillLibrary: () => ({ data: [], error: null }) as never,
  };
});
vi.mock(import("~/state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: ((command: { label: string }) => (value: object) =>
    mocks.run(command.label.split(":").at(-1), value)) as never,
}));
vi.mock(import("~/localApi"), async (importOriginal) => ({
  ...(await importOriginal()),
  readLocalApi: () =>
    ({ contextMenu: { show: mocks.menu }, dialogs: { confirm: mocks.confirm } }) as never,
}));
vi.mock(import("../../ui/toast"), async (importOriginal) => ({
  ...(await importOriginal()),
  toastManager: { add: mocks.toast, close: vi.fn() } as never,
}));

import { spaceKey } from "@yunoo/client-runtime/state/open-space";
import { useSpaceStore } from "~/spaceStore";
import { SharedTooltipProvider } from "../../ui/shared-tooltip";
import { SidebarProvider } from "../../ui/sidebar";
import { NewBot } from "../bot/NewBot";
import { WaitingElsewhere } from "./EmptySpace";
import { SpaceFormDialog } from "./SpaceForm";
import { useSpaceFormStore } from "./spaceFormStore";
import { SpaceSwitcher } from "./SpaceSwitcher";
import { useChangeSpaceItem } from "./useSpaceActions";

const success = (value: object | null = null) => ({ _tag: "Success", value });

function MoveBot({
  choice,
  environmentId = ENV,
  who = ines,
}: {
  readonly choice: string;
  readonly environmentId?: EnvironmentId;
  readonly who?: Bot;
}) {
  const changeSpace = useChangeSpaceItem();
  return (
    <button type="button" onClick={() => changeSpace.choose(environmentId, who, choice)}>
      {changeSpace
        .item(environmentId, who.id)
        .children?.map((item) => `${item.checked ? "✓" : ""}${item.label}`)
        .join("|")}
    </button>
  );
}

const screenOf = (extra: React.ReactNode = null, router = "/inbox") =>
  render(
    <SidebarProvider>
      <SharedTooltipProvider>
        <SpaceSwitcher />
        <SpaceFormDialog />
        {extra}
      </SharedTooltipProvider>
    </SidebarProvider>,
    { router },
  );

const setUp = async () => {
  await page.viewport(1280, 800);
  vi.resetAllMocks();
  mocks.run.mockResolvedValue(success());
  mocks.editable = true;
  mocks.shop = true;
  mocks.vps = false;
  mocks.away = false;
  mocks.image = undefined;
  mocks.shared = false;
  mocks.behind = false;
  // A test that failed with the window open does not leave it over the next one.
  useSpaceFormStore.setState({ form: null });
  useSpaceStore.setState({ open: inHome, lastThreads: {}, known: {} });
};

const MADE_AT = "2026-12-30T00:00:00.000Z";
const switcher = page.getByTestId("space-switcher");

it("lists the spaces with their bots, and what waits in the others only", async () => {
  await setUp();
  await using _screen = await screenOf();
  await expect.element(switcher).toHaveAccessibleName("Space: Pottery. Change space");
  await switcher.click();
  await expect
    .element(page.getByRole("menuitemradio", { name: "Pottery, 2 bots", exact: true }))
    .toHaveAttribute("aria-checked", "true");
  await expect
    .element(page.getByRole("menuitemradio", { name: "Bookshop, 1 bot, 2 waiting for you" }))
    .toBeVisible();
  await expect.element(page.getByTestId(`space-waiting-${HOME}`)).not.toBeInTheDocument();
});

it("changes space from the keyboard, and back to all of them", async () => {
  await setUp();
  await using _screen = await screenOf();
  switcher.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByTestId(`space-${HOME}`)).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}{Enter}");
  await expect.poll(() => useSpaceStore.getState().open).toEqual(inShop);
  await switcher.click();
  await page.getByTestId("space-all").click();
  expect(useSpaceStore.getState().open).toBeNull();
});

it("keeps the bot being made, and its page, in the space chosen", async () => {
  await setUp();
  // As in the app, the page and its draft go when the address changes.
  const NewBotRoute = () =>
    useLocation().pathname === "/bots/new" ? <NewBot role="" color="#38a8f5" /> : null;
  await using screen = await screenOf(<NewBotRoute />, "/bots/new");
  const name = screen.getByRole("textbox", { name: "Name" });
  await name.fill("Lola");
  await switcher.click();
  await page.getByTestId(`space-${SHOP}`).click();
  await expect.poll(() => useSpaceStore.getState().open).toEqual(inShop);
  // Leaving the page would only show once the router has moved.
  await screen.router!.load();
  expect(screen.router!.state.location.pathname).toBe("/bots/new");
  await expect.element(name).toHaveValue("Lola");
});

it("says what waits elsewhere, and goes to every space", async () => {
  await setUp();
  await using screen = await screenOf(<WaitingElsewhere />);
  await expect.element(screen.getByText("2 requests are waiting in other spaces.")).toBeVisible();
  await screen.getByRole("button", { name: "See everything together" }).click();
  expect(useSpaceStore.getState().open).toBeNull();
});

it("adds nothing but a new space while there is only one", async () => {
  await setUp();
  mocks.shop = false;
  await using _screen = await screenOf();
  await expect.element(switcher).toHaveAccessibleName("Your spaces");
  await switcher.click();
  await expect.element(page.getByTestId(`space-${HOME}`)).toBeVisible();
  await expect.element(page.getByTestId("space-new")).toBeVisible();
  await expect.element(page.getByTestId("space-all")).not.toBeInTheDocument();
});

it("lets a device that may only read choose a space, and nothing else", async () => {
  await setUp();
  mocks.editable = false;
  await using _screen = await screenOf();
  await switcher.click();
  await expect.element(page.getByTestId("space-all")).toBeVisible();
  await expect.element(page.getByTestId("space-new")).not.toBeInTheDocument();
  await expect.element(page.getByTestId(`space-edit-${SHOP}`)).not.toBeInTheDocument();
  await page.getByTestId(`space-${SHOP}`).click();
  expect(useSpaceStore.getState().open).toEqual(inShop);
});

it("says what is wrong with a name, then creates the space with its bots and opens it", async () => {
  await setUp();
  const made = SpaceId.make("made");
  mocks.run.mockResolvedValue(success({ id: made, updatedAt: MADE_AT }));
  await using _screen = await screenOf();
  await switcher.click();
  await page.getByTestId("space-new").click();
  const create = page.getByRole("button", { name: "Create the space" });
  await create.click();
  await expect.element(page.getByRole("alert")).toHaveTextContent("Give this space a name.");
  const name = page.getByRole("textbox", { name: "Name of the space" });
  await expect.element(name).toHaveFocus();
  await name.fill(" bookSHOP ");
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Another space already has this name.");
  await create.click();
  expect(mocks.run).not.toHaveBeenCalled();

  await name.fill("Summer classes");
  await page.getByRole("radio", { name: "Sprout" }).click();
  await page.getByRole("checkbox", { name: "Paul, now in Bookshop" }).click();
  await page.getByRole("checkbox", { name: "Nour, now in Pottery" }).click();
  await create.click();
  await expect
    .poll(() => useSpaceStore.getState().open)
    .toEqual({ environmentId: ENV, spaceId: made });
  expect(mocks.run).toHaveBeenCalledExactlyOnceWith("create", {
    environmentId: ENV,
    input: {
      name: "Summer classes",
      // The first one no space has.
      color: "#a8842c",
      icon: "sprout",
      addBots: [paul.id, nour.id],
    },
  });
  await expect.element(name).not.toBeInTheDocument();
});

it("sends only what changed, and keeps the bots of the first space in it", async () => {
  await setUp();
  await using _screen = await screenOf();
  await switcher.click();
  await page.getByTestId(`space-${HOME}`).hover();
  await page.getByTestId(`space-edit-${HOME}`).click();
  const own = page.getByRole("checkbox", { name: /^Inès, choose another space/ });
  // Nothing takes it out from here, and the browser would wait for it to be enabled.
  await own.click({ force: true });
  await expect.element(own).toHaveAttribute("aria-checked", "true");
  await page.getByRole("textbox", { name: "Name of the space" }).fill("");
  await page.getByRole("checkbox", { name: "Paul, now in Bookshop" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(() => mocks.run.mock.calls)
    .toEqual([
      ["update", { environmentId: ENV, input: { id: HOME, name: null, addBots: [paul.id] } }],
    ]);
});

it("says which bots go back before it deletes a space", async () => {
  await setUp();
  mocks.menu.mockResolvedValue("delete");
  mocks.confirm.mockResolvedValue(true);
  mocks.run.mockResolvedValue(success({ movedBots: [paul.id] }));
  await using _screen = await screenOf();
  switcher.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByTestId(`space-${HOME}`)).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(page.getByTestId(`space-${SHOP}`)).toHaveFocus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await expect
    .poll(() => mocks.run.mock.calls)
    .toEqual([["delete", { environmentId: ENV, input: { id: SHOP } }]]);
  expect(mocks.confirm.mock.calls[0]![0]).toMatch(/^Delete Bookshop\?\nPaul: back to Pottery/);
  await expect
    .poll(() => mocks.toast.mock.calls[0]?.[0])
    .toMatchObject({ title: "Bookshop is deleted", description: "Back in Pottery: Paul." });
  const offered = mocks.menu.mock.calls[0]![0] as ReadonlyArray<{ id: string; disabled?: boolean }>;
  expect(offered.map(({ id, disabled }) => [id, disabled ?? false])).toEqual([
    ["edit", false],
    ["up", false],
    ["down", true],
    ["delete", false],
  ]);
});

it("changes a space where its latest version is, or else sends all that a server missed", async () => {
  await setUp();
  mocks.vps = true;
  mocks.shared = true;
  mocks.behind = true;
  const recolor = async () => {
    await switcher.click();
    await page.getByTestId(`space-${SHOP}`).hover();
    await page.getByTestId(`space-edit-${SHOP}`).click();
    await page.getByRole("radio", { name: "Ochre" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => mocks.run.mock.calls.length).toBe(1);
    return mocks.run.mock.calls[0];
  };
  const change = { id: SHOP, color: "#a8842c", after: "2026-12-21T00:00:00.000Z" };
  {
    await using _screen = await screenOf();
    expect(await recolor()).toEqual(["update", { environmentId: VPS, input: change }]);
  }
  mocks.run.mockClear();
  mocks.away = true;
  await using _screen = await screenOf();
  const whole = { ...change, name: "Library", icon: "house" };
  expect(await recolor()).toEqual(["update", { environmentId: ENV, input: whole }]);
});

it("says that a deleted space stays while a server that holds it is away", async () => {
  await setUp();
  mocks.vps = true;
  mocks.away = true;
  mocks.shared = true;
  mocks.menu.mockResolvedValue("delete");
  mocks.confirm.mockResolvedValue(true);
  mocks.run.mockResolvedValue(success({ movedBots: [paul.id] }));
  await using _screen = await screenOf();
  switcher.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByTestId(`space-${HOME}`)).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(page.getByTestId(`space-${SHOP}`)).toHaveFocus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await expect
    .poll(() => mocks.toast.mock.calls[0]?.[0]?.description)
    .toMatch(/^Back in the first space of their machine: Paul\. It stays in gray until the return/);
  expect(mocks.run).toHaveBeenCalledExactlyOnceWith("delete", {
    environmentId: ENV,
    input: { id: SHOP, after: "2026-12-10T00:00:00.000Z" },
  });
});

it("moves a bot, says where it went and takes it back", async () => {
  await setUp();
  await using screen = await screenOf(<MoveBot choice={`space:${SHOP}`} />);
  const move = screen.getByRole("button", { name: "✓Pottery|Bookshop|New space…" });
  await move.click();
  await expect
    .poll(() => mocks.toast.mock.calls[0]?.[0])
    .toMatchObject({ title: "Inès is now in Bookshop", actionProps: { children: "Undo" } });
  mocks.toast.mock.calls[0]![0].actionProps.onClick();
  await expect
    .poll(() => mocks.run.mock.calls)
    .toEqual([
      ["update", { environmentId: ENV, input: { id: SHOP, addBots: [ines.id] } }],
      ["update", { environmentId: ENV, input: { id: HOME, addBots: [ines.id] } }],
    ]);
});

it("opens the form with the bot when a new space is asked for it", async () => {
  await setUp();
  await using screen = await screenOf(<MoveBot choice="new-space" />);
  await screen.getByRole("button", { name: /New space…/ }).click();
  await expect
    .element(page.getByRole("checkbox", { name: "Inès" }))
    .toHaveAttribute("aria-checked", "true");
});

it("makes one space with the bots of two servers, and says who can write to whom", async () => {
  await setUp();
  mocks.vps = true;
  const made = SpaceId.make("made");
  const look = { name: "Summer", color: "#a8842c", icon: null };
  mocks.run.mockResolvedValue(success({ id: made, ...look, updatedAt: MADE_AT }));
  await using _screen = await screenOf();
  await switcher.click();
  await page.getByTestId("space-new").click();
  await page.getByRole("textbox", { name: "Name of the space" }).fill("Summer");
  await page.getByRole("checkbox", { name: "Inès, now in Pottery" }).click();
  const note = page.getByText(/Two bots only write to each other on the same one\.$/);
  await expect.element(note).not.toBeInTheDocument();
  await page.getByRole("checkbox", { name: "Léa, now in Garden" }).click();
  await expect.element(note).toBeVisible();
  await page.getByRole("button", { name: "Create the space" }).click();
  await expect
    .poll(() => mocks.run.mock.calls)
    .toEqual([
      ["create", { environmentId: ENV, input: { ...look, addBots: [ines.id] } }],
      [
        "create",
        {
          environmentId: VPS,
          input: { ...look, addBots: [lea.id], shared: { id: made, updatedAt: MADE_AT } },
        },
      ],
    ]);
});

it("moves a bot to a space of another server, which its own starts holding", async () => {
  await setUp();
  mocks.vps = true;
  await using screen = await screenOf(
    <MoveBot choice={`space:${SHOP}`} environmentId={VPS} who={lea} />,
  );
  await screen.getByRole("button", { name: "Pottery|Bookshop|✓Garden|New space…" }).click();
  await expect
    .poll(() => mocks.run.mock.calls)
    .toEqual([
      [
        "create",
        {
          environmentId: VPS,
          input: {
            name: "Bookshop",
            color: "#c8643c",
            icon: null,
            addBots: [lea.id],
            shared: { id: SHOP, updatedAt: "2026-12-10T00:00:00.000Z" },
          },
        },
      ],
    ]);
});

it("keeps the space of a disconnected server in the list, where it can only be opened", async () => {
  await setUp();
  mocks.vps = true;
  mocks.away = true;
  await using _screen = await screenOf();
  await switcher.click();
  const row = page.getByRole("menuitemradio", { name: "Garden, 1 bot · Disconnected" });
  await expect.element(row).toBeVisible();
  await expect.element(page.getByTestId(`space-edit-${GARDEN}`)).not.toBeInTheDocument();
  await row.click();
  expect(useSpaceStore.getState().open).toEqual({ environmentId: VPS, spaceId: GARDEN });
});

/** Red on its left half, blue on its right one, twice as wide as high. */
const redAndBlue = async (type = "image/png") => {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [600, 300];
  const context = canvas.getContext("2d")!;
  context.fillStyle = "rgb(255, 0, 0)";
  context.fillRect(0, 0, 300, 300);
  context.fillStyle = "rgb(0, 0, 255)";
  context.fillRect(300, 0, 300, 300);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type));
  return new File([blob!], "shop", { type });
};
/** The color of a point of an image, from 0 to 1 on each side: "red", "blue" or "empty". */
const colorsOf = async (dataUrl: string, points: ReadonlyArray<readonly [number, number]>) => {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  return {
    size: [image.naturalWidth, image.naturalHeight],
    colors: points.map(([x, y]) => {
      const at = (part: number, length: number) => Math.min(length - 1, Math.floor(part * length));
      const [red, , blue, alpha] = context.getImageData(
        at(x, canvas.width),
        at(y, canvas.height),
        1,
        1,
      ).data;
      return alpha! < 255 ? "empty" : red! > blue! ? "red" : "blue";
    }),
  };
};
const CORNERS = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
] as const;
const openForm = async () => {
  await switcher.click();
  await page.getByTestId(`space-${SHOP}`).hover();
  await page.getByTestId(`space-edit-${SHOP}`).click();
};
const file = page.getByTestId("space-image-file");
const stage = page.getByRole("group", { name: "Image to place" });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const sentImage = () =>
  (mocks.run.mock.calls[0]?.[1] as { input: { image: string } } | undefined)?.input.image;

it("keeps what the frame shows of an image, placed from the keyboard", async () => {
  await setUp();
  await using _screen = await screenOf();
  await openForm();
  button("Import an image").element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(button("Browse my files")).toHaveFocus();
  await userEvent.upload(file, await redAndBlue());
  await expect.element(stage).toHaveFocus();
  // Far more than there is: it stops with its left side on the frame's.
  for (let step = 0; step < 20; step += 1) await userEvent.keyboard("{ArrowRight}");
  await userEvent.keyboard("{ArrowDown}{Tab}");
  await expect.element(page.getByRole("slider", { name: "Size" })).toHaveFocus();
  await userEvent.keyboard("{Tab}{Tab}{Enter}");
  await expect.element(button("Replace the image")).toBeVisible();
  await expect.element(page.getByRole("radiogroup", { name: "Color" })).not.toBeInTheDocument();
  await button("Save").click();
  await expect.poll(sentImage).toMatch(/^data:image\/(webp|png);base64,/);
  expect(mocks.run).toHaveBeenCalledExactlyOnceWith("update", {
    environmentId: ENV,
    input: { id: SHOP, image: sentImage() },
  });
  expect(await colorsOf(sentImage()!, CORNERS)).toEqual({
    size: [300, 300],
    colors: ["red", "red", "red", "red"],
  });
});

it("moves the image with the mouse, and sizes it with the wheel and the slider", async () => {
  await setUp();
  await using _screen = await screenOf();
  await openForm();
  await button("Add an image").click();
  await userEvent.upload(file, await redAndBlue("image/jpeg"));
  const slider = page.getByRole("slider", { name: "Size" });
  await expect.element(stage).toHaveFocus();
  stage.element().dispatchEvent(new WheelEvent("wheel", { deltaY: -400, cancelable: true }));
  await expect.poll(() => Number((slider.element() as HTMLInputElement).value)).toBeGreaterThan(1);
  await slider.fill("2");
  await userEvent.dragAndDrop(stage, stage, {
    sourcePosition: { x: 300, y: 136 },
    targetPosition: { x: 20, y: 136 },
  });
  await button("Keep").click();
  await button("Save").click();
  await expect.poll(sentImage).toBeDefined();
  expect(await colorsOf(sentImage()!, CORNERS)).toEqual({
    size: [150, 150],
    colors: ["blue", "blue", "blue", "blue"],
  });
});

it("changes nothing for a file that is no image, nor for a step back", async () => {
  await setUp();
  await using _screen = await screenOf();
  await openForm();
  const name = page.getByRole("textbox", { name: "Name of the space" });
  await name.fill("Books");
  await button("Import an image").click();
  await userEvent.upload(file, new File(["nope"], "shop.png", { type: "image/png" }));
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("This image can't be opened. Try a PNG, a JPEG or a WebP.");
  // Set in the page: `upload` would send its 20 MB through the test runner.
  const large = new DataTransfer();
  large.items.add(
    new File([new Uint8Array(20 * 1024 * 1024 + 1)], "shop.png", { type: "image/png" }),
  );
  const input = file.element() as HTMLInputElement;
  input.files = large.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("This image is too large. Choose one under 20 MB.");
  await userEvent.upload(file, await redAndBlue("image/webp"));
  await expect.element(stage).toHaveFocus();
  // One step at a time, and the window stays with what was typed. A click on the title takes the
  // focus out of the step, to the window itself.
  await page.getByRole("heading", { name: "Place the image" }).click();
  await userEvent.keyboard("{Escape}");
  await expect.element(button("Browse my files")).toBeVisible();
  await page.getByRole("heading", { name: "Choose an image" }).click();
  await userEvent.keyboard("{Escape}");
  await expect.element(name).toHaveValue("Books");
  await expect.element(button("Import an image")).toBeVisible();
  await button("Save").click();
  await expect
    .poll(() => mocks.run.mock.calls)
    .toEqual([["update", { environmentId: ENV, input: { id: SHOP, name: "Books" } }]]);
});

it("takes an image away, and shows the icon and the color of before", async () => {
  await setUp();
  mocks.image = `${"a".repeat(64)}.webp`;
  await using _screen = await screenOf();
  await openForm();
  await button("Remove").click();
  await expect.element(page.getByRole("radio", { name: "Clay" })).toBeChecked();
  await expect.element(page.getByRole("radio", { name: "First letter" })).toBeChecked();
  await button("Save").click();
  await expect
    .poll(() => mocks.run.mock.calls)
    .toEqual([["update", { environmentId: ENV, input: { id: SHOP, image: null } }]]);
});
