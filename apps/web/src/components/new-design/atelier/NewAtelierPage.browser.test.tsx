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
    .toHaveAttribute("aria-current", "page");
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
