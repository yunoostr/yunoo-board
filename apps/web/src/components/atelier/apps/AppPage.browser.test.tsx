import {
  AppAccessError,
  type AppAccount,
  type AppAccounts,
  type AppActions,
  type AppSetAccessInput,
  type Bot,
  BotId,
  EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";
import { AppPage } from "./AppPage";

const here = EnvironmentId.make("here");
const [lea, hugo, plume] = ["lea", "hugo", "plume"].map((id) => BotId.make(id)) as [
  BotId,
  BotId,
  BotId,
];

const state = vi.hoisted(() => ({
  accounts: { accounts: [] } as unknown,
  server: 0,
  /** What the page asked to change. */
  changes: [] as Array<unknown>,
  /** The next change waits for this, and is refused for this reason. */
  hold: null as Promise<void> | null,
  refusal: null as string | null,
}));

const answers = vi.hoisted(() => async (data: () => unknown) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  // The registry outlives a test: each one reads a server of its own.
  const atom = Atom.family((_server: number) => Atom.make(() => AsyncResult.success(data())));
  return (() => atom(state.server)) as never;
});

/** The server's part: it holds the rights, and answers with the account's bots. */
const apply = ({ accountId, botId, access }: AppSetAccessInput) => {
  if (state.refusal !== null) {
    return AsyncResult.failure(
      Cause.fail(new AppAccessError({ reason: state.refusal as AppAccessError["reason"] })),
    );
  }
  const { accounts } = state.accounts as AppAccounts;
  const held = accounts.find((account) => account.id === accountId)!;
  const bots = [
    ...held.bots.filter((bot) => bot.id !== botId),
    ...(access === "none" ? [] : [{ id: botId, access }]),
  ];
  state.accounts = {
    accounts: accounts.map((account) => (account === held ? { ...account, bots } : account)),
  } satisfies AppAccounts;
  return AsyncResult.success(bots);
};

const bots = [
  { id: lea, name: "Lea", role: "Support", skills: [], picture: { kind: "face" } },
  { id: hugo, name: "Hugo", role: "Team lead", skills: [], picture: { kind: "face" } },
  { id: plume, name: "Plume", role: "Writing", skills: [], picture: { kind: "face" } },
] as unknown as ReadonlyArray<Bot>;

vi.mock(import("../AtelierEnvironment"), async (original) => ({
  ...(await original()),
  useAtelierEnvironment: () => ({ environmentId: here, connected: [] }),
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => null) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => async (value: { readonly input: AppSetAccessInput }) => {
    state.changes.push(value.input);
    await state.hold;
    return apply(value.input);
  }) as never,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() =>
    new Map([
      [here, { environment: { capabilities: { apps: true } }, settings: { appsEnabled: true } }],
    ])) as never,
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useBotsOf: () => ({ environmentId: here, bots, loaded: true }),
  useBotLayouts: (() => [
    {
      environmentId: here,
      layout: {
        ungrouped: [lea],
        groups: [{ id: "team", name: "Product", botIds: [hugo, plume] }],
      },
    },
  ]) as never,
}));
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlState: () => ({ _tag: "Loading" }),
}));
vi.mock(import("~/state/apps"), async () => ({
  appEnvironment: {
    catalog: await answers(() => ({ apps: [] })),
    accounts: await answers(() => state.accounts),
    actions: await answers((): AppActions => ({
      read: [{ name: "GMAIL_FETCH_EMAILS", title: "Fetch emails" }],
      write: [
        { name: "GMAIL_SEND_EMAIL", title: "Send Email" },
        { name: "GMAIL_RUN", title: "Run it" },
      ],
    })),
  } as never,
}));
vi.mock(import("~/state/issueTrackers"), async () => ({
  issueTrackerEnvironment: {
    connections: await answers(() => ({
      trackers: [{ tracker: "linear", connected: true, account: "Lea", scopes: [] }],
      bindings: {},
    })),
  } as never,
}));
vi.mock(import("~/state/sourceControl"), async (original) => ({
  ...(await original()),
  sourceControlEnvironment: {
    discovery: await answers(() => ({ sourceControlProviders: [] })),
  } as never,
}));

const gmail = (id: string, more: Partial<AppAccount> = {}): AppAccount => ({
  id,
  app: "gmail",
  status: "connected",
  label: null,
  connectedAt: "2026-12-04T12:00:00.000Z",
  bots: [],
  ...more,
});
const open = (accounts: ReadonlyArray<AppAccount>, slug = "gmail") => {
  state.accounts = { accounts } satisfies AppAccounts;
  state.server += 1;
  state.changes = [];
  state.hold = null;
  state.refusal = null;
  return render(<AppPage slug={slug} env={undefined} />, { router: `/atelier/apps/${slug}` });
};
it("gives an app to a first bot to read, and shows it once the server holds it", async () => {
  await using screen = await open([gmail("ca_1")]);
  let answer = () => {};
  state.hold = new Promise((resolve) => (answer = resolve));
  await expect.element(screen.getByText("No bot has Gmail yet.")).toBeVisible();
  // One account: nothing says which.
  await expect.element(screen.getByRole("tab")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Give to a bot" }));
  await expect.element(page.getByRole("group", { name: "Product" })).toBeVisible();
  await userEvent.type(page.getByRole("textbox", { name: "Search a bot" }), "hug");
  await expect.element(page.getByRole("button", { name: "Plume" })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Hugo" }));
  expect(state.changes).toEqual([{ accountId: "ca_1", botId: hugo, access: "read" }]);
  await expect.element(screen.getByText("No bot has Gmail yet.")).toBeVisible();
  answer();
  await expect.element(screen.getByText("Team lead")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Access of Hugo: Read", exact: true }))
    .toBeInTheDocument();
});

it("tells apart two accounts with the same name", async () => {
  await using screen = await open([
    gmail("ca_1", { label: "team@example.com" }),
    gmail("ca_2", { label: "pro@example.com" }),
    gmail("ca_3", { label: "team@example.com" }),
  ]);
  const tabs = [...screen.container.querySelectorAll('[role="tab"]')];
  expect(tabs.map((tab) => tab.textContent)).toEqual([
    "team@example.com (1)",
    "pro@example.com",
    "team@example.com (3)",
  ]);
});

it("numbers accounts from the oldest, however the server lists them", async () => {
  await using screen = await open([
    gmail("ca_a", { connectedAt: "2026-12-06T12:00:00.000Z" }),
    gmail("ca_c", { label: "team@example.com", connectedAt: "2026-12-05T12:00:00.000Z" }),
    gmail("ca_b", { connectedAt: "2026-12-04T12:00:00.000Z", bots: [{ id: lea, access: "read" }] }),
  ]);
  const tabs = [...screen.container.querySelectorAll('[role="tab"]')];
  expect(tabs.map((tab) => tab.textContent)).toEqual([
    "Account 1",
    "team@example.com",
    "Account 3",
  ]);
  // The first tab is the oldest account, not the first one listed.
  await expect.element(screen.getByText("Support")).toBeVisible();
});

it("changes a bot's level or takes the app away, on the account shown only", async () => {
  await using screen = await open([
    gmail("ca_1", { label: "team@example.com", bots: [{ id: lea, access: "read" }] }),
    gmail("ca_2", { bots: [{ id: hugo, access: "write" }] }),
  ]);
  await expect.element(screen.getByRole("tab", { name: "team@example.com" })).toBeVisible();
  await userEvent.click(screen.getByRole("tab", { name: "Account 2" }));
  await expect.element(screen.getByText("Support")).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "Access of Hugo: Read and write" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: /^Read Search/ }));
  await expect
    .element(screen.getByRole("button", { name: "Access of Hugo: Read", exact: true }))
    .toBeVisible();

  // Still there while the server has not taken it away.
  state.refusal = "storage";
  const level = screen.getByRole("button", { name: "Access of Hugo: Read", exact: true });
  await userEvent.click(level);
  await userEvent.click(page.getByRole("menuitem", { name: "Remove" }));
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Could not save.");
  await expect.element(level).toBeVisible();

  state.refusal = null;
  await userEvent.click(level);
  await userEvent.click(page.getByRole("menuitem", { name: "Remove" }));
  await expect.element(screen.getByText("No bot has Gmail yet.")).toBeVisible();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  expect(state.changes).toEqual([
    { accountId: "ca_2", botId: hugo, access: "read" },
    { accountId: "ca_2", botId: hugo, access: "none" },
    { accountId: "ca_2", botId: hugo, access: "none" },
  ]);
});

it("shows a bot that cannot be read by its id, only to take the app away", async () => {
  await using screen = await open([
    gmail("ca_1", { bots: [{ id: BotId.make("broken"), access: "write", waiting: true }] }),
  ]);
  await userEvent.click(screen.getByRole("button", { name: "Access of broken: Read and write" }));
  await expect.element(page.getByRole("menuitem", { name: "Remove" })).toBeVisible();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});

it("tells what each level allows, then names every action", async () => {
  await using screen = await open([gmail("ca_1")]);
  await expect.element(screen.getByText("Search and read messages")).toBeVisible();
  await expect.element(screen.getByText("Reply, send and publish")).toBeVisible();
  await expect.element(screen.getByText("and 1 other action")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "See the 3 actions, one by one" }));
  await expect.element(screen.getByText("Run it")).toBeVisible();
});

it("leads Linear to its settings, with nothing to give", async () => {
  await using screen = await open([], "linear");
  await expect.element(screen.getByText("All your bots")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Linear settings" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Give to a bot" }))
    .not.toBeInTheDocument();
});
