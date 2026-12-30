import {
  type AppAccount,
  type AppAccounts,
  type AppActions,
  type AppsCatalog,
  type AppSignIn,
  type Bot,
  BotId,
  EnvironmentId,
  type SkillLibraryEntry,
} from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { NewDesignFrame } from "../../../../test/newDesignFrame";
import { render } from "../../../../test/render";
import { NewAppPage } from "./NewAppPage";
import { NewAtelierPage } from "./NewAtelierPage";
import { NewSkillPage } from "./NewSkillPage";

const here = EnvironmentId.make("here");
const lea = BotId.make("lea");

const state = vi.hoisted(() => ({
  accounts: [] as ReadonlyArray<unknown>,
  signIns: [] as ReadonlyArray<unknown>,
  /** What Lea has, as the server last sent it. */
  skills: [] as ReadonlyArray<string>,
  server: 0,
}));

const answers = vi.hoisted(() => async (data: () => unknown) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  // The registry outlives a test: each one reads a server of its own.
  const atom = Atom.family((_server: number) => Atom.make(() => AsyncResult.success(data())));
  return (() => atom(state.server)) as never;
});

const skill = {
  name: "write-release",
  description: "Writes the release notes",
  category: "writing",
  botIds: [],
  versions: [{ path: "/skills/write-release/SKILL.md", origin: "claude" }],
} as unknown as SkillLibraryEntry;

vi.mock(import("../../atelier/AtelierEnvironment"), async (original) => ({
  ...(await original()),
  useAtelierEnvironment: () => ({ environmentId: here, connected: [] }),
}));
vi.mock(import("../../atelier/servers/useAtelierServers"), async (original) => ({
  ...(await original()),
  useAtelierServers: (() => ({ servers: [], configs: {}, canAdd: false })) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentSessionAnswered: () => true,
  useEnvironmentScope: () => true,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => ({
    environmentId: here,
    label: "here",
    connection: { phase: "offline" },
    serverConfig: { environment: { capabilities: { appSignIn: true, composioKey: true } } },
  })) as never,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() =>
    new Map([
      [here, { environment: { capabilities: { apps: true } }, settings: { appsEnabled: true } }],
    ])) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  // Saved: the bot's own list follows on its own.
  useAtomCommand: (() => async () => AsyncResult.success(null)) as never,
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
    useBotsOf: () => ({
      environmentId: here,
      bots: [
        { id: lea, name: "Lea", skills: state.skills, picture: { kind: "face" } } as unknown as Bot,
      ],
      loaded: true,
    }),
    useBotLayouts: (() => []) as never,
    useSkillLibrary: () => query([skill]),
    useSkillDrafts: () => query([]),
    useSkillContent: (() =>
      query({ text: "Write them.", truncated: false, files: [], addedAt: null })) as never,
  };
});
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlState: () => ({ _tag: "Loading" }),
}));
vi.mock(import("~/state/apps"), async () => ({
  appEnvironment: {
    catalog: await answers((): AppsCatalog => ({
      apps: [{ slug: "gmail", name: "Gmail", description: "Mail", categories: [] }],
    })),
    accounts: await answers(
      () => ({ accounts: state.accounts as ReadonlyArray<AppAccount> }) satisfies AppAccounts,
    ),
    signIns: await answers(() => state.signIns),
    actions: await answers((): AppActions => ({
      read: [{ name: "GMAIL_FETCH_EMAILS", title: "Fetch emails" }],
      write: [],
    })),
    ownApp: await answers(() => null),
    status: await answers(() => ({ cutAt: null })),
    history: await answers(() => null),
    setAccess: { label: "set-access" },
    signIn: { label: "sign-in" },
    cancelSignIn: { label: "cancel-sign-in" },
    disconnect: { label: "disconnect" },
    olderHistory: { label: "older-history" },
    restore: { label: "restore" },
  } as never,
}));
vi.mock(import("~/state/issueTrackers"), async () => ({
  issueTrackerEnvironment: {
    connections: await answers(() => ({ trackers: [], bindings: {} })),
  } as never,
}));
vi.mock(import("~/state/sourceControl"), async (original) => ({
  ...(await original()),
  sourceControlEnvironment: {
    discovery: await answers(() => ({ sourceControlProviders: [] })),
  } as never,
}));

const gmail: AppAccount = {
  id: "ca_1",
  app: "gmail",
  status: "connected",
  label: null,
  connectedAt: "2026-12-04T12:00:00.000Z",
  bots: [],
};
const signIn: AppSignIn = {
  id: "ca_new",
  app: "gmail",
  state: "waiting",
  url: "https://connect.composio.dev/link/lk_fake",
};

it.each<{
  readonly when: string;
  readonly account: AppAccount;
  readonly signIns?: ReadonlyArray<AppSignIn>;
}>([
  { when: "no bot has the app", account: gmail },
  { when: "a bot has it", account: { ...gmail, bots: [{ id: lea, access: "read" }] } },
  { when: "its account expired", account: { ...gmail, status: "expired" } },
  { when: "another account is being connected", account: gmail, signIns: [signIn] },
])("keeps the menu of an app when $when", async ({ account, signIns = [] }) => {
  await page.viewport(1440, 900);
  state.accounts = [account];
  state.signIns = signIns;
  state.server += 1;
  await using _screen = await render(
    <NewDesignFrame>
      <NewAppPage slug="gmail" env={undefined} />
    </NewDesignFrame>,
  );
  const menu = page.getByRole("button", { name: "More", exact: true });
  await expect.element(menu).toBeVisible();
  expect(menu.elements()).toHaveLength(1);
  await userEvent.click(menu);
  for (const name of ["Add an account", "Composio settings", "Disconnect…"]) {
    await expect.element(page.getByRole("menuitem", { name })).toBeVisible();
  }
});

it.each([
  {
    where: "the skill's page",
    open: () => <NewSkillPage name="write-release" env={undefined} />,
    name: "Give write-release to Lea",
  },
  {
    where: "the bot's sheet",
    open: () => <NewAtelierPage search={{ bot: lea, tab: "skills" }} />,
    name: "write-release",
  },
])("forgets a switch once the bot's list moved, on $where", async ({ open, name }) => {
  await page.viewport(1440, 900);
  state.accounts = [];
  state.signIns = [];
  state.skills = [];
  state.server += 1;
  const ui = () => <NewDesignFrame>{open()}</NewDesignFrame>;
  await using screen = await render(ui());
  const button = page.getByRole("switch", { name });
  await expect.element(button).not.toBeChecked();
  await userEvent.click(button);
  await expect.element(button).toBeChecked();

  state.skills = ["write-release"];
  await screen.rerender(ui());
  await expect.element(button).toBeChecked();

  // Taken away from another page or device: the list is again what it was before the click.
  state.skills = [];
  await screen.rerender(ui());
  await expect.element(button).not.toBeChecked();
});
