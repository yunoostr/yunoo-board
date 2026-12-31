import { useLocation } from "@tanstack/react-router";
import {
  type AppAccount,
  type AppAccounts,
  type AppsCatalog,
  AuthProvidersManageScope,
  type Bot,
  BotId,
  EnvironmentId,
  type IssueTrackerConnectionList,
  type SkillLibraryEntry,
  type SourceControlDiscoveryResult,
} from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";
import type { AtelierSearch } from "../../atelier/atelierSearch";
import type { AtelierServer } from "../../atelier/servers/useAtelierServers";

const here = EnvironmentId.make("here");
const lea = BotId.make("lea");

// The thread list needs live environments; the frame only gives it a place.
vi.mock(import("../../Sidebar"), () => ({ default: (() => null) as never }));

import { AppFrame } from "../AppFrame";
import { NewAtelierPage } from "./NewAtelierPage";

const state = vi.hoisted(() => ({
  capable: true,
  enabled: true,
  isOwner: true,
  /** Whether this device may change the Composio key, on a server that takes one. */
  managesKey: true,
  accounts: { accounts: [] } as unknown,
  catalog: { apps: [] } as unknown,
  /** The servers added by hand. */
  byHand: [] as Array<unknown>,
  canAdd: true,
  /** Since when every app is cut; null on a server that cannot cut them. */
  cutAt: null as string | null,
  server: 0,
  /** What was asked of the server, in order. */
  asked: [] as Array<string>,
}));

/** A server that answers with the data the test chose, and notes what it was asked. */
const answers = vi.hoisted(() => async (name: string, data: () => unknown) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  // The registry outlives a test: each one reads a server of its own.
  const atom = Atom.family((_server: number) =>
    Atom.make(() => {
      state.asked.push(name);
      const answer = data();
      return answer === null ? AsyncResult.initial(true) : AsyncResult.success(answer);
    }),
  );
  return (() => atom(state.server)) as never;
});

const since = "2026-12-04T09:00:00.000Z";
const byHand = (
  name: string,
  { access, ...status }: Partial<AtelierServer["config"] & AtelierServer["status"]> = {},
) =>
  ({
    name: name.toLowerCase().replace(" ", "-"),
    label: name,
    config: {
      enabled: true,
      transport: { type: "http", url: "https://mcp.example/•••", headers: [] },
      ...(access === undefined ? {} : { access }),
    },
    status: { name, summary: "", signIn: "no-sign-in", ...status },
  }) as unknown as AtelierServer;
const bot = {
  id: lea,
  name: "Lea",
  createdAt: since,
  skills: [],
  picture: { kind: "face" },
} as unknown as Bot;
const skill = {
  name: "write-release",
  description: "Writes the release notes",
  category: "writing",
  botIds: [lea],
  versions: [{ path: "/skills/write-release", origin: "claude" }],
} as unknown as SkillLibraryEntry;

vi.mock(import("../../atelier/AtelierEnvironment"), async (original) => ({
  ...(await original()),
  useAtelierEnvironment: () => ({ environmentId: here, connected: [] }),
}));
vi.mock(import("../../atelier/servers/useAtelierServers"), async (original) => ({
  ...(await original()),
  useAtelierServers: ((environmentId: EnvironmentId | null) => ({
    servers: environmentId === null ? [] : state.byHand,
    configs: {},
    canAdd: environmentId !== null && state.canAdd,
  })) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentSessionAnswered: () => true,
  useEnvironmentScope: (_, scope) =>
    state.isOwner && (scope !== AuthProvidersManageScope || state.managesKey),
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: ((environmentId: EnvironmentId | null) =>
    environmentId === null
      ? null
      : {
          environmentId,
          label: "atelier-linux",
          serverConfig: { environment: { capabilities: { composioKey: true } } },
        }) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { readonly label: string }) => async () => {
    if (command.label.endsWith("key-saved-at")) return AsyncResult.success(null);
    state.asked.push("set-key");
    return AsyncResult.success({
      _tag: "saved",
      linked: { apps: [{ slug: "gmail", name: "Gmail", accounts: 1, label: null }], expired: 0 },
      botsHaveAccess: false,
    });
  }) as never,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() =>
    new Map([
      [
        here,
        {
          environment: {
            capabilities: state.capable ? { apps: true, appHistory: state.cutAt !== null } : {},
          },
          settings: { appsEnabled: state.enabled },
        },
      ],
    ])) as never,
}));
vi.mock(import("~/state/bots"), async (original) => {
  const query = <A,>(data: A) => ({
    data,
    dataUpdatedAt: 0,
    error: null,
    failure: null,
    isPending: false,
    isSuccess: true,
    refresh: () => {},
  });
  return {
    ...(await original()),
    useBotsOf: () => ({ environmentId: here, bots: [bot], loaded: true }),
    useSkillLibrary: () => query([skill]),
    useSkillDrafts: () => query([]),
  };
});
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlState: () => ({ _tag: "Loading" }),
}));

vi.mock(import("~/state/apps"), async () => ({
  appEnvironment: {
    catalog: await answers("catalog", () => state.catalog),
    accounts: await answers("accounts", () => state.accounts),
    status: await answers("status", () => ({ cutAt: state.cutAt })),
    restore: { label: "restore" },
  } as never,
}));
vi.mock(import("~/state/issueTrackers"), async () => ({
  issueTrackerEnvironment: {
    connections: await answers(
      "trackers",
      () =>
        ({
          trackers: [{ tracker: "linear", connected: true, account: "Lea", scopes: [] }],
          bindings: {},
        }) as unknown as IssueTrackerConnectionList,
    ),
  } as never,
}));
vi.mock(import("~/state/sourceControl"), async (original) => ({
  ...(await original()),
  sourceControlEnvironment: {
    discovery: await answers(
      "hosts",
      () => ({ sourceControlProviders: [] }) as unknown as SourceControlDiscoveryResult,
    ),
  } as never,
}));

function Page() {
  return (
    <AppFrame>
      <NewAtelierPage search={useLocation({ select: (at) => at.search }) as AtelierSearch} />
    </AppFrame>
  );
}
const catalogOf = (
  ...apps: ReadonlyArray<readonly [slug: string, name: string, category: string]>
) =>
  ({
    apps: apps.map(([slug, name, category]) => ({
      slug,
      name,
      description: `About ${name}`,
      categories: [category],
    })),
  }) satisfies AppsCatalog;
const gmail: AppAccount = {
  id: "a1",
  app: "gmail",
  status: "connected",
  label: null,
  connectedAt: since,
  bots: [{ id: lea, access: "read" }],
};
const open = async (changes: Partial<typeof state> = {}, at = "/atelier") => {
  await page.viewport(1440, 900);
  Object.assign(
    state,
    {
      capable: true,
      enabled: true,
      isOwner: true,
      managesKey: true,
      byHand: [],
      canAdd: true,
      cutAt: null,
      accounts: { accounts: [gmail] } satisfies AppAccounts,
      catalog: catalogOf(
        ["gmail", "Gmail", "messages"],
        ["slack", "Slack", "messages"],
        ["outlook", "Outlook", "messages"],
        ["discord", "Discord", "messages"],
        ["notion", "Notion", "docs"],
      ),
      server: state.server + 1,
      asked: [],
    },
    changes,
  );
  return render(<Page />, { router: at });
};
const places = page.getByRole("navigation", { name: "Places of the Atelier" });

it.each([
  ["the setting is off", { enabled: false }],
  ["the server does not know apps", { capable: false }],
  ["the person is not the owner", { isOwner: false }],
])("keeps to skills and asks nothing about apps when %s", async (_, changes) => {
  await using _screen = await open(changes);
  await expect.element(page.getByText("write-release").first()).toBeVisible();
  await expect.element(page.getByRole("tab", { name: "Apps" })).not.toBeInTheDocument();
  await expect.element(page.getByText("Popular apps")).not.toBeInTheDocument();
  expect(state.asked).toEqual([]);
});

it("puts a category on a shelf and opens the whole of it", async () => {
  await using screen = await open();
  const shelf = page.getByRole("region", { name: "Messages and email" });
  await expect.element(shelf).toBeVisible();
  // A category of one is in the list, without a shelf of its own.
  await expect.element(page.getByRole("region", { name: "Writing" })).not.toBeInTheDocument();
  await shelf.getByRole("button", { name: "See all" }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.search).toMatchObject({ view: "messages" }),
  );
  await expect
    .element(places.getByRole("button", { name: /^Messages and email/ }))
    .toHaveAttribute("aria-current", "true");
  await expect.element(page.getByText("Discord", { exact: true })).toBeVisible();

  await places.getByRole("button", { name: /^In your Atelier/ }).click();
  await expect.element(page.getByText("Gmail", { exact: true })).toBeVisible();
  await expect.element(page.getByText("write-release")).toBeVisible();
  await expect.element(page.getByText("Slack", { exact: true })).not.toBeInTheDocument();
});

it("offers to add what a search does not find", async () => {
  await using _screen = await open();
  await expect.element(page.getByRole("region", { name: "Popular apps" })).toBeVisible();
  await userEvent.keyboard("/");
  await userEvent.keyboard("nowhere to be found");
  await expect.element(page.getByText("Nothing matches")).toBeVisible();
  await page.getByRole("button", { name: "Add", exact: true }).last().click();
  for (const way of ["Create with a bot", "Import a folder", "From GitHub", "Connect an app"]) {
    await expect.element(page.getByRole("menuitem", { name: way })).toBeVisible();
  }
});

it("shows what is connected and searches a catalog of thousands", async () => {
  await using screen = await open(
    {
      accounts: {
        accounts: [
          {
            id: "a1",
            app: "gmail",
            status: "connected",
            label: null,
            connectedAt: "2026-12-04T09:00:00.000Z",
            bots: [{ id: lea, access: "read" }],
          },
          {
            id: "a2",
            app: "hubspot",
            status: "expired",
            label: null,
            connectedAt: "2026-12-04T09:00:00.000Z",
            bots: [],
          },
        ],
      } satisfies AppAccounts,
      catalog: {
        apps: [
          ...Array.from({ length: 2600 }, (_, index) => ({
            slug: `app${index}`,
            name: `Service ${index}`,
            description: "Keeps records",
            categories: ["data"],
          })),
          {
            slug: "aviary",
            name: "Aviary",
            description: "Counts birds",
            categories: [],
          },
        ],
      } satisfies AppsCatalog,
    },
    "/atelier?view=mine&tab=apps",
  );
  await expect.element(screen.getByText("Connection expired")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Reconnect HubSpot" })).toBeVisible();
  await expect.element(screen.getByRole("img", { name: "Bots: Lea" }).first()).toBeVisible();

  const search = screen.getByRole("textbox", { name: "Search an app" });
  await userEvent.type(search, "service");
  await expect.element(screen.getByText("Service 59", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Service 60", { exact: true })).not.toBeInTheDocument();
  await userEvent.clear(search);
  await userEvent.type(search, "birds");
  await expect.element(screen.getByText("Aviary", { exact: true })).toBeVisible();
  // Typing never asks the server again.
  expect(state.asked.filter((each) => each === "catalog")).toHaveLength(1);
});

const connected = (id: string, app: string): AppAccount => ({ ...gmail, id, app });

it.each([
  [
    "its plan is used up",
    { pausedAt: "2026-12-21T09:00:00.000Z" },
    /plan has no calls left.*: Gmail and Slack\./,
    { role: "link", name: "See my plan" },
  ],
  [
    "its key is refused",
    { problem: "rejected-key" },
    /no longer accepts your key.*: Gmail and Slack\./,
    { role: "button", name: "Put the key back" },
  ],
] as const)("says once which apps are paused when %s", async (_, why, text, way) => {
  await using screen = await open(
    {
      accounts: {
        accounts: [
          connected("a1", "gmail"),
          connected("a2", "slack"),
          { ...connected("a3", "hubspot"), status: "expired" },
        ],
        ...why,
      } satisfies AppAccounts,
    },
    "/atelier?view=mine",
  );
  await expect.element(screen.getByText(text)).toBeVisible();
  await expect.element(screen.getByRole(way.role, { name: way.name })).toBeVisible();
  expect(screen.getByText("Paused", { exact: true }).elements()).toHaveLength(2);
  // Signing in again is still to do; Linear does not go through Composio.
  await expect.element(screen.getByText("Connection expired")).toBeVisible();
  await expect.element(screen.getByText("All bots").first()).toBeVisible();
});

it.each([
  ["its plan is used up", { pausedAt: "2026-12-21T09:00:00.000Z" }, /plan has no calls left/],
  ["its key is refused", { problem: "rejected-key" }, /no longer accepts your key/],
] as const)("says that every app is cut, and the way back, when %s too", async (_, why, text) => {
  await using screen = await open(
    {
      accounts: { accounts: [connected("a1", "gmail")], ...why } satisfies AppAccounts,
      cutAt: "2026-12-21T09:00:00.000Z",
    },
    "/atelier?view=mine",
  );
  await expect.element(screen.getByText(text)).toBeVisible();
  await expect.element(screen.getByText(/Composio have been cut since/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Restore" })).toBeVisible();
});

it("shows nothing that the person's apps would push down once they are read", async () => {
  await using screen = await open({ accounts: null });
  await expect.element(screen.getByText("Reading your apps…")).toBeVisible();
  await expect.element(screen.getByText("Popular apps")).not.toBeInTheDocument();
});

it("offers to connect Composio in one line, without asking for its catalog", async () => {
  await using screen = await open({
    accounts: { accounts: [], problem: "no-key" } satisfies AppAccounts,
  });
  await expect.element(screen.getByRole("button", { name: "Connect Composio" })).toBeVisible();
  await expect.element(screen.getByText("Linear", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Google Calendar").first()).toBeVisible();
  expect(state.asked).not.toContain("catalog");
});

it("connects Composio over the page, and keeps the window once the button is gone", async () => {
  const withoutKey = { accounts: { accounts: [], problem: "no-key" } satisfies AppAccounts };
  await using screen = await open(withoutKey);
  await userEvent.click(screen.getByRole("button", { name: "Connect Composio" }));
  await userEvent.click(page.getByRole("button", { name: "I already have a key" }));
  await userEvent.type(page.getByRole("textbox", { name: "Composio key" }), "ak_fakeProject01");
  state.accounts = { accounts: [] } satisfies AppAccounts;
  state.server += 1;
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Your app is here")).toBeVisible();
  expect(state.asked).toContain("set-key");
  await userEvent.click(page.getByRole("button", { name: "See my apps" }));
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Connect Composio" }))
    .not.toBeInTheDocument();
});

it("shows where Composio stands without the button to a device that may not change the key", async () => {
  await using screen = await open({
    managesKey: false,
    accounts: { accounts: [], problem: "rejected-key" } satisfies AppAccounts,
  });
  await expect.element(screen.getByText("Composio does not accept your key")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Change the key" }))
    .not.toBeInTheDocument();
});

it("shows for one bot the apps it has, then those it can be given", async () => {
  const account = (id: string, app: string, bots: AppAccounts["accounts"][number]["bots"]) => ({
    id,
    app,
    status: "connected" as const,
    label: null,
    connectedAt: "2026-12-04T09:00:00.000Z",
    bots,
  });
  await using screen = await open(
    {
      accounts: {
        accounts: [
          account("a1", "gmail", [{ id: lea, access: "read" }]),
          account("a2", "slack", []),
        ],
      },
    },
    "/atelier?bot=lea&tab=apps",
  );
  const block = (title: string) =>
    screen.getByRole("heading", { name: title }).element().closest("section")?.textContent;
  await expect.element(screen.getByRole("heading", { name: "The other apps" })).toBeVisible();
  expect(block("Their apps")).toContain("Gmail");
  expect(block("The other apps")).toContain("Slack");
});

it.each([
  ["q=notion", "Nothing Lea has matches."],
  ["reconnect=true", "Lea has nothing here yet."],
])(
  "says that nothing is there for one bot with %s, rather than an empty page",
  async (narrowing, said) => {
    await using screen = await open({}, `/atelier?bot=lea&tab=apps&${narrowing}`);
    await expect.element(screen.getByText(said)).toBeVisible();
    await expect.element(screen.getByText("Popular apps")).not.toBeInTheDocument();
  },
);

it("shows what to connect for one bot when no other app is connected", async () => {
  await using screen = await open({}, "/atelier?bot=lea&tab=apps");
  await expect.element(screen.getByText("Popular apps")).toBeVisible();
  await expect.element(screen.getByText("The other apps")).not.toBeInTheDocument();
});

it("shows the servers added by hand among the apps, and says which one does not answer", async () => {
  const forLea = { bots: [{ id: lea, since }], withoutBot: false };
  const forNobody = { bots: [], withoutBot: false };
  await using screen = await open(
    {
      byHand: [
        byHand("Customer base", { access: forLea }),
        byHand("Old tracker", { signIn: "unreachable" }),
        byHand("Spare parts", { access: forNobody }),
      ],
    },
    "/atelier?view=mine&tab=apps",
  );
  const row = (name: string) =>
    screen.getByRole("button", { name, exact: true }).element().closest("li")?.textContent;
  await expect.element(screen.getByText("Customer base")).toBeVisible();
  expect(row("Customer base")).toContain("Added by hand");
  await expect.element(screen.getByRole("img", { name: "Bots: Lea" }).first()).toBeVisible();
  expect(row("Old tracker")).toMatch(/Does not answer.*All bots/);
  expect(row("Spare parts")).toContain("Give");
  const search = screen.getByRole("textbox", { name: "Search an app" });
  await userEvent.type(search, "cust");
  await expect.element(screen.getByText("Old tracker")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Customer base")).toBeVisible();
});

it.each([
  ["reconnect=true", ["Old tracker"]],
  ["show=unused", ["Spare parts"]],
  ["show=given", ["Customer base", "Old tracker"]],
])("filters the servers added by hand with %s", async (filter, names) => {
  await using screen = await open(
    {
      byHand: [
        byHand("Customer base"),
        byHand("Old tracker", { signIn: "signed-out" }),
        byHand("Spare parts", { access: { bots: [], withoutBot: true } }),
      ],
    },
    `/atelier?tab=apps&${filter}`,
  );
  await expect.element(screen.getByText(names[0]!)).toBeVisible();
  const shown = ["Customer base", "Old tracker", "Spare parts"].filter(
    (name) => screen.getByText(name).elements().length > 0,
  );
  expect(shown).toEqual(names);
});

it("splits the servers added by hand between those a bot has and the others", async () => {
  await using screen = await open(
    {
      byHand: [
        byHand("Customer base"),
        // Lea was deleted and made again since: it is another bot.
        byHand("Old tracker", {
          access: { bots: [{ id: lea, since: "2025-01-01T00:00:00.000Z" }], withoutBot: true },
        }),
      ],
    },
    "/atelier?bot=lea&tab=apps",
  );
  const block = (title: string) =>
    screen.getByRole("heading", { name: title }).element().closest("section")?.textContent;
  await expect.element(screen.getByRole("heading", { name: "The other apps" })).toBeVisible();
  expect(block("Their apps")).toContain("Customer base");
  expect(block("The other apps")).toContain("Old tracker");
});

it("opens the form from the Add menu, for whoever may add a server", async () => {
  await using screen = await open({});
  await userEvent.click(screen.getByRole("button", { name: "Add", exact: true }));
  await expect.element(page.getByRole("menuitem", { name: "Connect an app" })).toBeVisible();
  await userEvent.click(page.getByRole("menuitem", { name: "Add a server by hand" }));
  await expect.element(page.getByRole("dialog", { name: "Add a server by hand" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Cancel" }));
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it.each([
  ["this device may not add one", { canAdd: false }, 1],
  ["the Atelier has no apps", { enabled: false }, 0],
])("does not offer to add a server when %s", async (_, changes, apps) => {
  await using screen = await open(changes);
  await userEvent.click(screen.getByRole("button", { name: "Add", exact: true }));
  await expect.element(page.getByRole("menuitem", { name: "Import a folder" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Connect an app" }).elements()).toHaveLength(apps);
  expect(page.getByRole("menuitem", { name: "Add a server by hand" }).elements()).toHaveLength(0);
});
