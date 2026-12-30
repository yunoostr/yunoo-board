import { type SpaceRef, spaceView } from "@yunoo/client-runtime/state/open-space";
import { shownSpaces } from "@yunoo/client-runtime/state/spaces";
import { type Bot, type BotId, EnvironmentId, SpaceId } from "@yunoo/contracts";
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
  shared: false,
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
            spaces: [space(HOME, null), ...(mocks.shop ? [space(SHOP, "Bookshop")] : [])],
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
                    ...(mocks.shared ? [space(SHOP, "Bookshop")] : []),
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
  whenSpaceListed: async () => undefined,
}));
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
  return { ...(await importOriginal()), useSidebarBots: bots, readSidebarBots: bots };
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
import { SpaceFormDialog } from "./SpaceForm";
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

const screenOf = (extra: React.ReactNode = null) =>
  render(
    <SidebarProvider>
      <SharedTooltipProvider>
        <SpaceSwitcher />
        <SpaceFormDialog />
        {extra}
      </SharedTooltipProvider>
    </SidebarProvider>,
    { router: "/inbox" },
  );

const setUp = async () => {
  await page.viewport(1280, 800);
  vi.resetAllMocks();
  mocks.run.mockResolvedValue(success());
  mocks.editable = true;
  mocks.shop = true;
  mocks.vps = false;
  mocks.away = false;
  mocks.shared = false;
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
  await page.getByRole("checkbox", { name: "Nour" }).click();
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
  await own.click();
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
  await userEvent.keyboard("{Enter}{ArrowDown}");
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
  await userEvent.keyboard("{Enter}{ArrowDown}");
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
  await page.getByRole("checkbox", { name: "Inès" }).click();
  const note = page.getByText("Two bots only write to each other on the same one.");
  await expect.element(note).not.toBeInTheDocument();
  await page.getByRole("checkbox", { name: "Léa" }).click();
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
