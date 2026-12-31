import {
  AppAccessError,
  AppConnectionError,
  type AppOwnApp,
  type AppAccount,
  type AppAccounts,
  type AppActions,
  type AppCancelSignInResult,
  type AppDisconnectInput,
  type AppDisconnectResult,
  type AppHistory,
  type AppSetAccessInput,
  type AppSignIn,
  type AppSignInInput,
  type AppsCatalog,
  type Bot,
  BotId,
  EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Redacted from "effect/Redacted";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { NewDesignFrame } from "../../../../test/newDesignFrame";
import { render } from "../../../../test/render";
import { NewAppPage } from "./NewAppPage";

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
  /** The sign-ins the server sends, and how it sends a change. */
  signIns: [] as ReadonlyArray<unknown>,
  push: () => {},
  link: "https://connect.composio.dev/link/lk_fake",
  /** What the person's own app takes, and why the next sign-in does not start. */
  ownApp: null as unknown,
  signInRefusal: null as string | null,
  canceled: "canceled" as string,
  disconnected: { _tag: "disconnected" } as unknown,
  /** The latest calls of the app; null on a server that keeps none. */
  history: null as unknown,
  cutAt: null as string | null,
}));

const answers = vi.hoisted(() => async (data: () => unknown) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  // The registry outlives a test: each one reads a server of its own.
  const atom = Atom.family((_server: number) => Atom.make(() => AsyncResult.success(data())));
  return (() => atom(state.server)) as never;
});

/** What the server sends on its own. */
const live = vi.hoisted(() => async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const atom = Atom.family((_server: number) =>
    Atom.make((get) => {
      state.push = () => get.setSelf(AsyncResult.success(state.signIns));
      return AsyncResult.success(state.signIns);
    }),
  );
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

const sends = (signIns: ReadonlyArray<AppSignIn>) => {
  state.signIns = signIns;
  state.push();
};
const commands = {
  "sign-in": ({ app, replaces }: AppSignInInput) => {
    if (state.signInRefusal !== null) {
      const reason = state.signInRefusal as AppConnectionError["reason"];
      return AsyncResult.failure(Cause.fail(new AppConnectionError({ reason })));
    }
    const signIn: AppSignIn = {
      id: "ca_new",
      app,
      ...(replaces === undefined ? {} : { replaces }),
      state: "waiting",
      url: state.link,
    };
    sends([signIn]);
    return AsyncResult.success(signIn);
  },
  "cancel-sign-in": () => {
    sends([]);
    return AsyncResult.success(state.canceled as AppCancelSignInResult);
  },
  disconnect: ({ accountId }: AppDisconnectInput) => {
    const answer = state.disconnected as AppDisconnectResult;
    if (answer._tag === "disconnected") {
      const { accounts } = state.accounts as AppAccounts;
      state.accounts = { accounts: accounts.filter((account) => account.id !== accountId) };
    }
    return AsyncResult.success(answer);
  },
  "set-access": apply,
};

const bots = [
  { id: lea, name: "Lea", role: "Support", skills: [], picture: { kind: "face" } },
  { id: hugo, name: "Hugo", role: "Team lead", skills: [], picture: { kind: "face" } },
  { id: plume, name: "Plume", role: "Writing", skills: [], picture: { kind: "face" } },
] as unknown as ReadonlyArray<Bot>;

vi.mock(import("../../atelier/AtelierEnvironment"), async (original) => ({
  ...(await original()),
  useAtelierEnvironment: () => ({ environmentId: here, connected: [] }),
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
    serverConfig: { environment: { capabilities: { appSignIn: true, composioKey: true } } },
  })) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { readonly label: keyof typeof commands }) =>
    async (value: { readonly input: never }) => {
      state.changes.push(value.input);
      await state.hold;
      return commands[command.label](value.input);
    }) as never,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() =>
    new Map([
      [
        here,
        {
          environment: { capabilities: { apps: true, appHistory: state.history !== null } },
          settings: { appsEnabled: true },
        },
      ],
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
    catalog: await answers((): AppsCatalog => ({
      apps: [
        { slug: "gmail", name: "Gmail", description: "Mail", categories: [] },
        { slug: "notion", name: "Notion", description: "Pages", categories: [] },
        { slug: "twitter", name: "X", description: "Posts", categories: [], ownApp: true },
      ],
    })),
    signIns: await live(),
    setAccess: { label: "set-access" },
    signIn: { label: "sign-in" },
    cancelSignIn: { label: "cancel-sign-in" },
    disconnect: { label: "disconnect" },
    ownApp: await answers(() => state.ownApp),
    accounts: await answers(() => state.accounts),
    history: await answers(() => state.history),
    olderHistory: { label: "older-history" },
    status: await answers(() => ({ cutAt: state.cutAt })),
    restore: { label: "restore" },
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
const CALLBACK = "https://backend.composio.dev/api/v1/auth-apps/add";
const ownApp = (ready = false): AppOwnApp => ({
  fields: [
    { name: "client_id", label: "Client ID" },
    { name: "client_secret", label: "Client secret" },
  ],
  callbackUrl: CALLBACK,
  ready,
});
/** What the last change sent, with its codes in clear. */
const sentCodes = () => {
  const { codes, ...rest } = state.changes.at(-1) as AppSignInInput;
  const given = Object.entries(codes ?? {}).map(([name, code]) => [name, Redacted.value(code)]);
  return { ...rest, codes: Object.fromEntries(given) };
};
/** With a `history`, on a server that also has every app cut. */
const open = async (
  accounts: ReadonlyArray<AppAccount>,
  slug = "gmail",
  more: Omit<AppAccounts, "accounts"> = {},
  history: AppHistory | null = null,
) => {
  state.accounts = { accounts, ...more } satisfies AppAccounts;
  state.server += 1;
  state.changes = [];
  state.hold = null;
  state.refusal = null;
  state.signIns = [];
  state.link = "https://connect.composio.dev/link/lk_fake";
  state.ownApp = ownApp();
  state.signInRefusal = null;
  state.canceled = "canceled";
  state.disconnected = { _tag: "disconnected" };
  state.history = history;
  state.cutAt = history === null ? null : "2026-12-29T12:00:00.000Z";
  await page.viewport(1440, 900);
  return render(
    <NewDesignFrame>
      <NewAppPage slug={slug} env={undefined} />
    </NewDesignFrame>,
    { router: `/atelier/apps/${slug}` },
  );
};
/** The tab a click takes, and where it was sent. */
const takeTab = () => {
  const tab = { document: document.implementation.createHTMLDocument(), closed: false };
  const close = vi.fn();
  const opened = vi.spyOn(window, "open").mockReturnValue({ ...tab, close } as never);
  return {
    opened,
    close,
    addresses: () => [...tab.document.querySelectorAll("a")].map((link) => link.href),
    [Symbol.dispose]: () => opened.mockRestore(),
  };
};

it("gives an app to a first bot to read, and shows it once the server holds it", async () => {
  await using screen = await open([gmail("ca_1")]);
  let answer = () => {};
  state.hold = new Promise((resolve) => (answer = resolve));
  await expect.element(given(screen, "Hugo")).not.toBeChecked();
  // One account: nothing says which.
  await expect.element(accountTabs(screen)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Give to a bot" }).last());
  await expect.element(page.getByRole("group", { name: "Product" })).toBeVisible();
  await userEvent.type(page.getByRole("textbox", { name: "Search a bot" }), "hug");
  await expect.element(page.getByRole("button", { name: "Plume" })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Hugo" }));
  expect(state.changes).toEqual([{ accountId: "ca_1", botId: hugo, access: "read" }]);
  await expect.element(given(screen, "Hugo")).not.toBeChecked();
  answer();
  await expect.element(given(screen, "Hugo")).toBeChecked();
  await expect
    .element(screen.getByRole("button", { name: "Access of Hugo: Read", exact: true }))
    .toBeInTheDocument();
});

/** The switch that gives the app to a bot. */
const given = (screen: Awaited<ReturnType<typeof open>>, bot: string, app = "Gmail") =>
  screen.getByRole("switch", { name: `Give ${app} to ${bot}` });

/** The accounts of the app, apart from the tabs of the Atelier. */
const accountTabs = (screen: Awaited<ReturnType<typeof open>>) =>
  screen.getByRole("tablist", { name: "Accounts" }).getByRole("tab");

it("tells apart two accounts with the same name", async () => {
  await using screen = await open([
    gmail("ca_1", { label: "team@example.com" }),
    gmail("ca_2", { label: "pro@example.com" }),
    gmail("ca_3", { label: "team@example.com" }),
  ]);
  const tabs = accountTabs(screen).elements();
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
  const tabs = accountTabs(screen).elements();
  expect(tabs.map((tab) => tab.textContent)).toEqual([
    "Account 1",
    "team@example.com",
    "Account 3",
  ]);
  // The first tab is the oldest account, not the first one listed.
  await expect.element(given(screen, "Lea")).toBeChecked();
});

it("changes a bot's level or takes the app away, on the account shown only", async () => {
  await using screen = await open([
    gmail("ca_1", { label: "team@example.com", bots: [{ id: lea, access: "read" }] }),
    gmail("ca_2", { bots: [{ id: hugo, access: "write" }] }),
  ]);
  await expect.element(screen.getByRole("tab", { name: "team@example.com" })).toBeVisible();
  await userEvent.click(screen.getByRole("tab", { name: "Account 2" }));
  await expect.element(given(screen, "Lea")).not.toBeChecked();

  await userEvent.click(screen.getByRole("button", { name: "Access of Hugo: Read and write" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: /^Read Search/ }));
  await expect
    .element(screen.getByRole("button", { name: "Access of Hugo: Read", exact: true }))
    .toBeVisible();

  // Still there while the server has not taken it away.
  state.refusal = "storage";
  const level = screen.getByRole("button", { name: "Access of Hugo: Read", exact: true });
  await userEvent.click(given(screen, "Hugo"));
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Could not save.");
  await expect.element(level).toBeVisible();

  state.refusal = null;
  await userEvent.click(given(screen, "Hugo"));
  await expect.element(given(screen, "Hugo")).not.toBeChecked();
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
  await expect.element(given(screen, "broken")).toBeChecked();
  await expect.element(screen.getByText(/^Its file cannot be read/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Access of/ })).not.toBeInTheDocument();
  await userEvent.click(given(screen, "broken"));
  await expect.element(given(screen, "broken")).not.toBeInTheDocument();
  expect(state.changes).toEqual([{ accountId: "ca_1", botId: "broken", access: "none" }]);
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

it("connects an app in the browser, then offers it to a first bot, which has nothing before", async () => {
  using tab = takeTab();
  await using screen = await open([], "notion");
  await expect.element(given(screen, "Hugo", "Notion")).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Connect Notion" }));
  expect(state.changes).toEqual([{ app: "notion" }]);
  await expect.element(screen.getByText("Finish in your browser")).toBeVisible();
  expect(tab.addresses()).toEqual([state.link]);
  await userEvent.click(screen.getByRole("button", { name: "Reopen" }));
  await vi.waitFor(() => expect(tab.addresses()).toEqual([state.link, state.link]));

  state.accounts = { accounts: [gmail("ca_new", { app: "notion", label: "Studio" })] };
  sends([{ id: "ca_new", app: "notion", state: "connected" }]);
  await expect.element(given(screen, "Hugo", "Notion")).toBeEnabled();
  await expect.element(given(screen, "Hugo", "Notion")).not.toBeChecked();
  await expect.element(screen.getByText("Studio")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Give to a bot" }).first());
  await userEvent.click(page.getByRole("button", { name: "Hugo" }));
  await expect
    .element(screen.getByRole("button", { name: "Access of Hugo: Read", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByText("Connected", { exact: true })).toBeVisible();
});

it("gives up on a sign-in, and says when Composio did not confirm it", async () => {
  using _tab = takeTab();
  await using screen = await open([], "notion");
  const connect = screen.getByRole("button", { name: "Connect Notion" });
  await userEvent.click(connect);
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await expect.element(connect).toBeEnabled();
  await expect.element(screen.getByText(/Composio did not answer/)).not.toBeInTheDocument();

  state.canceled = "unconfirmed";
  await userEvent.click(connect);
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await expect.element(screen.getByText(/no bot will have it/)).toBeVisible();

  state.canceled = "canceled";
  await userEvent.click(connect);
  await expect.element(screen.getByText(/no bot will have it/)).not.toBeInTheDocument();
});

it("starts again after a sign-in that was not finished", async () => {
  await using screen = await open([], "notion");
  sends([{ id: "ca_old", app: "notion", state: "unfinished" }]);
  await expect.element(screen.getByText(/was not finished/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Connect Notion" })).toBeEnabled();
});

it("never opens an address that is not Composio's sign-in page", async () => {
  using tab = takeTab();
  await using screen = await open([], "notion");
  for (const link of [
    "https://connect.composio.dev.example.com/link",
    "http://connect.composio.dev/link",
    "javascript:alert(1)",
  ]) {
    state.link = link;
    tab.close.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Connect Notion" }));
    await vi.waitFor(() => expect(tab.close).toHaveBeenCalledOnce());
    await userEvent.click(screen.getByRole("button", { name: "Reopen" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  }
  expect(tab.addresses()).toEqual([]);
});

it("signs an expired account in again, in its own place", async () => {
  using _tab = takeTab();
  await using screen = await open([
    gmail("ca_1", { status: "expired", bots: [{ id: lea, access: "write" }] }),
  ]);
  await userEvent.click(screen.getByRole("button", { name: "Reconnect Gmail" }));
  expect(state.changes).toEqual([{ app: "gmail", replaces: "ca_1" }]);
  await expect.element(screen.getByText(/your bots keep their access/)).toBeVisible();
  await expect.element(given(screen, "Lea")).toBeChecked();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await expect.element(screen.getByRole("button", { name: "Reconnect Gmail" })).toBeEnabled();
});

it("names the bots that lose an account, and asks again when there are others", async () => {
  await using screen = await open([gmail("ca_1", { bots: [{ id: lea, access: "read" }] })]);
  await userEvent.click(screen.getByRole("button", { name: "More" }).first());
  await userEvent.click(page.getByRole("menuitem", { name: "Disconnect…" }));
  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog.getByText("Lea loses access to this account.")).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Disconnect" });
  state.disconnected = {
    _tag: "confirm",
    bots: [
      { id: lea, access: "read" },
      { id: hugo, access: "read" },
    ],
  };
  await userEvent.click(confirm);
  await expect.element(dialog.getByText("Lea and Hugo lose access to this account.")).toBeVisible();
  state.disconnected = { _tag: "disconnected" };
  await userEvent.click(confirm);
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.changes).toEqual([
    { accountId: "ca_1", confirmedBots: [lea] },
    { accountId: "ca_1", confirmedBots: [lea, hugo] },
  ]);
  await expect.element(screen.getByRole("button", { name: "Connect Gmail" })).toBeVisible();
});

it("says that the codes go with an account only when the server says they do", async () => {
  const x = (id: string): AppAccount => ({ ...gmail(id), app: "twitter" });
  const gone = /the codes of your app are deleted/;
  for (const codesGoWith of [undefined, "ca_other", "ca_1"]) {
    await using screen = await open([x("ca_1")], "twitter");
    state.ownApp = { ...ownApp(true), codesGoWith };
    await userEvent.click(screen.getByRole("button", { name: "More" }).first());
    await userEvent.click(page.getByRole("menuitem", { name: "Disconnect…" }));
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog.getByRole("button", { name: "Disconnect" })).toBeEnabled();
    if (codesGoWith === "ca_1") await expect.element(dialog.getByText(gone)).toBeVisible();
    else await expect.element(dialog.getByText(gone)).not.toBeInTheDocument();
  }
});

it("asks again, saying that the codes go too, when only the server knew it", async () => {
  const account: AppAccount = {
    ...gmail("ca_1", { bots: [{ id: lea, access: "read" }] }),
    app: "twitter",
  };
  await using screen = await open([account], "twitter");
  state.ownApp = ownApp(true);
  await userEvent.click(screen.getByRole("button", { name: "More" }).first());
  await userEvent.click(page.getByRole("menuitem", { name: "Disconnect…" }));
  const dialog = page.getByRole("alertdialog");
  const gone = dialog.getByText(/the codes of your app are deleted/);
  const confirm = dialog.getByRole("button", { name: "Disconnect" });
  await expect.element(confirm).toBeEnabled();
  await expect.element(gone).not.toBeInTheDocument();
  state.disconnected = { _tag: "confirm", bots: account.bots, codesGo: true };
  await userEvent.click(confirm);
  await expect.element(gone).toBeVisible();
  const notice = dialog.getByRole("alert");
  await expect.element(notice).toMatchTextContent(/codes of your app go with this account too/);
  await expect.element(notice).not.toMatchTextContent(/bots .* have changed/);
  // Then a bot was given it: the notice is about bots, and the codes stay said.
  state.disconnected = {
    _tag: "confirm",
    bots: [...account.bots, { id: hugo, access: "read" }],
    codesGo: true,
  };
  await userEvent.click(confirm);
  await expect.element(notice).toMatchTextContent(/bots that use this account have changed/);
  await expect.element(gone).toBeVisible();
  state.disconnected = { _tag: "disconnected" };
  await userEvent.click(confirm);
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.changes).toEqual([
    { accountId: "ca_1", confirmedBots: [lea] },
    { accountId: "ca_1", confirmedBots: [lea], confirmedCodes: true },
    { accountId: "ca_1", confirmedBots: [lea, hugo], confirmedCodes: true },
  ]);
});

it("names the accounts to disconnect as their tabs do", async () => {
  // Listed newest first: the numbers follow the tabs, not the list.
  await using screen = await open([
    gmail("ca_4", { connectedAt: "2026-12-07T12:00:00.000Z" }),
    gmail("ca_3", { label: "team@example.com", connectedAt: "2026-12-06T12:00:00.000Z" }),
    gmail("ca_2", { label: "pro@example.com", connectedAt: "2026-12-05T12:00:00.000Z" }),
    gmail("ca_1", { label: "team@example.com", connectedAt: "2026-12-04T12:00:00.000Z" }),
  ]);
  const names = ["team@example.com (1)", "pro@example.com", "team@example.com (3)", "Account 4"];
  const tabs = accountTabs(screen).elements();
  expect(tabs.map((tab) => tab.textContent)).toEqual(names);
  const more = screen.getByRole("button", { name: "More" }).first();
  await userEvent.click(more);
  await expect.element(page.getByRole("menuitem", { name: /^Disconnect/ }).first()).toBeVisible();
  const items = page.getByRole("menuitem", { name: /^Disconnect/ }).elements();
  expect(items.map((item) => item.textContent)).toEqual(names.map((name) => `Disconnect ${name}…`));

  await userEvent.click(page.getByRole("menuitem", { name: "Disconnect team@example.com (3)…" }));
  const dialog = page.getByRole("alertdialog");
  await expect
    .element(dialog.getByRole("heading", { name: "Disconnect team@example.com (3) from Gmail?" }))
    .toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Disconnect" }));
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.changes).toEqual([{ accountId: "ca_3", confirmedBots: [] }]);
});

it("disconnects the account it names when another one is added meanwhile", async () => {
  const first = gmail("ca_1", { label: "team@example.com" });
  await using screen = await open([first]);
  await userEvent.click(screen.getByRole("button", { name: "More" }).first());
  await userEvent.click(page.getByRole("menuitem", { name: "Disconnect…" }));
  const dialog = page.getByRole("alertdialog");
  await expect
    .element(dialog.getByRole("heading", { name: "Disconnect team@example.com from Gmail?" }))
    .toBeVisible();

  const added = gmail("ca_0", {
    label: "team@example.com",
    connectedAt: "2026-12-05T12:00:00.000Z",
  });
  state.accounts = { accounts: [added, first] };
  sends([{ id: "ca_0", app: "gmail", state: "connected" }]);
  await expect
    .element(dialog.getByRole("heading", { name: "Disconnect team@example.com (1) from Gmail?" }))
    .toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Disconnect" }));
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.changes).toEqual([{ accountId: "ca_1", confirmedBots: [] }]);
});

it("says before any click that an app needs one of the person's own", async () => {
  await using screen = await open([], "twitter");
  await expect
    .element(screen.getByText(/^Composio has no app of its own for X: it takes yours/))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Connect X" })).toBeVisible();
});

it("guides to the person's own app, and sends its codes once they are both there", async () => {
  using tab = takeTab();
  await using screen = await open([], "twitter");
  await userEvent.click(screen.getByRole("button", { name: "Connect X" }));
  expect(tab.opened).not.toHaveBeenCalled();
  const dialog = page.getByRole("dialog", { name: "Your X app" });
  await expect
    .element(dialog.getByRole("link", { name: "Open the portal" }))
    .toHaveAttribute("href", "https://console.x.com");
  await expect.element(dialog.getByText(CALLBACK)).toBeVisible();
  const connect = dialog.getByRole("button", { name: "Connect X" });
  await expect.element(connect).toBeDisabled();
  await userEvent.fill(dialog.getByLabelText("Client ID"), "my-id");
  await userEvent.fill(dialog.getByLabelText("Client secret"), " my-id ");
  await expect
    .element(dialog.getByRole("alert"))
    .toHaveTextContent("This is the same code twice. Copy the Client secret again.");
  await expect.element(connect).toBeDisabled();
  await userEvent.fill(dialog.getByLabelText("Client secret"), " my-secret ");

  // Refused: the dialog says so, and stays.
  state.signInRefusal = "refused-codes";
  await userEvent.click(connect);
  await expect
    .element(dialog.getByRole("alert"))
    .toMatchTextContent("Composio does not accept these codes.");
  expect(tab.close).toHaveBeenCalled();
  state.signInRefusal = null;
  await userEvent.click(connect);
  await expect.element(dialog).not.toBeInTheDocument();
  expect(sentCodes()).toEqual({
    app: "twitter",
    codes: { client_id: "my-id", client_secret: "my-secret" },
  });
  expect(tab.addresses()).toEqual(["https://connect.composio.dev/link/lk_fake"]);
  await expect.element(screen.getByText("Finish in your browser")).toBeVisible();
  // X refuses on its own page: the way back to the codes gives up on this sign-in first.
  await expect
    .element(screen.getByText(/the Client ID or the return address is probably wrong/))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Change the codes" }));
  expect(state.changes.at(-1)).toEqual({ id: "ca_new" });
  await expect.element(dialog.getByLabelText("Client ID")).toHaveValue("");
});

it("does not ask again for codes Composio has, unless they are to change", async () => {
  using _tab = takeTab();
  await using screen = await open([], "twitter");
  state.ownApp = ownApp(true);
  await userEvent.click(screen.getByRole("button", { name: "Connect X" }));
  const dialog = page.getByRole("dialog", { name: "Your X app" });
  await expect.element(dialog.getByText(/you do not have to paste them again/)).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Connect X" }));
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.changes).toEqual([{ app: "twitter" }]);

  sends([{ id: "ca_new", app: "twitter", state: "failed" }]);
  await expect.element(screen.getByText(/the Client secret is probably wrong/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Change the codes" }));
  await expect.element(dialog.getByLabelText("Client secret")).toBeVisible();
});

it("asks for the codes when an account cannot be signed in again without them", async () => {
  using tab = takeTab();
  await using screen = await open(
    [gmail("ca_1", { app: "twitter", status: "expired" })],
    "twitter",
  );
  state.signInRefusal = "codes-needed";
  await userEvent.click(screen.getByRole("button", { name: "Reconnect X" }));
  const dialog = page.getByRole("dialog", { name: "Your X app" });
  await userEvent.fill(dialog.getByLabelText("Client ID"), "my-id");
  await userEvent.fill(dialog.getByLabelText("Client secret"), "my-secret");
  expect(tab.close).toHaveBeenCalled();
  state.signInRefusal = null;
  await userEvent.click(dialog.getByRole("button", { name: "Connect X" }));
  await expect.element(dialog).not.toBeInTheDocument();
  expect(sentCodes()).toMatchObject({ app: "twitter", replaces: "ca_1" });
});

it("says under the name since when the app is lost, for which bots, and signs it in again", async () => {
  using _tab = takeTab();
  await using screen = await open([
    gmail("ca_1", {
      status: "expired",
      lostAt: "2026-12-21T12:00:00.000Z",
      bots: [
        { id: hugo, access: "write" },
        { id: plume, access: "read" },
      ],
    }),
  ]);
  await expect
    .element(
      screen.getByText(
        "The connection has expired, seen on December 21. Hugo and Plume can no longer use it.",
      ),
    )
    .toBeVisible();
  // Their rights stay, to see and to change.
  await expect.element(given(screen, "Hugo")).toBeChecked();
  // Said once: the only account is the one of the header.
  expect(screen.getByRole("button", { name: /Reconnect/ }).elements()).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Reconnect Gmail" }));
  expect(state.changes).toEqual([{ app: "gmail", replaces: "ca_1" }]);
});

it("names the lost account of several, and keeps its own button by its bots", async () => {
  await using screen = await open([
    gmail("ca_1", { label: "lea@example.com" }),
    gmail("ca_2", {
      label: "shop@example.com",
      status: "stopped",
      lostAt: "2026-12-21T12:00:00.000Z",
      connectedAt: "2026-12-05T12:00:00.000Z",
    }),
  ]);
  await expect
    .element(
      screen.getByText(
        "The connection of shop@example.com has stopped, seen on December 21. No bot uses it.",
      ),
    )
    .toBeVisible();
  await userEvent.click(screen.getByRole("tab", { name: "shop@example.com" }));
  await userEvent.click(screen.getByRole("button", { name: "Reconnect", exact: true }));
  expect(state.changes).toEqual([{ app: "gmail", replaces: "ca_2" }]);
});

it("says an app is paused with the plan, and changes nothing else on its page", async () => {
  await using screen = await open(
    [gmail("ca_1", { bots: [{ id: lea, access: "read" }] })],
    "gmail",
    {
      pausedAt: "2026-12-21T12:00:00.000Z",
    },
  );
  await expect
    .element(screen.getByText(/Your Composio plan has no calls left: no bot can use Gmail/))
    .toBeVisible();
  await expect.element(screen.getByText("Paused", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Connected", { exact: true })).not.toBeInTheDocument();
  await expect.element(given(screen, "Lea")).toBeChecked();
});

it("shows the latest calls to the app, and that every app is cut", async () => {
  const lines: AppHistory = {
    calls: [
      {
        id: "call",
        at: "2026-12-29T12:00:00.000Z",
        bot: { id: hugo, name: "Hugo" },
        app: "gmail",
        accountId: "ca_1",
        tool: { name: "GMAIL_SEND_EMAIL", title: "Send Email", kind: "write" },
        label: null,
        result: "refused",
        reason: "cut",
        times: 1,
      },
    ],
    bots: [],
    apps: ["gmail"],
  };
  await using screen = await open([gmail("ca_1")], "gmail", {}, lines);
  await expect.element(screen.getByText("Refused: your apps were cut.")).toBeVisible();
  await expect.element(screen.getByText(/No bot can use them\./)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Restore" })).toBeVisible();
  const whole = screen.getByRole("link", { name: "Whole history" });
  await expect.element(whole).toHaveAttribute("href", "/atelier/history?env=here&app=gmail");
});

it("says when the history has nothing about this app, whatever it holds of the others", async () => {
  const others: AppHistory = { calls: [], bots: [{ id: hugo, name: "Hugo" }], apps: ["slack"] };
  await using screen = await open([gmail("ca_1")], "gmail", {}, others);
  await expect.element(screen.getByText("Nothing in the history for this app.")).toBeVisible();
});
