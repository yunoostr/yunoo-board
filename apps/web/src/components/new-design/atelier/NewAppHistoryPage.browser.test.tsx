import {
  AppAccessError,
  type AppAccounts,
  type AppHistory,
  type AppHistoryCall,
  type AppHistoryInput,
  type AppsCatalog,
  type Bot,
  BotId,
  EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { NewDesignFrame } from "../../../../test/newDesignFrame";
import { render } from "../../../../test/render";
import type { AppHistorySearch } from "../../atelier/apps/appHistory.logic";
import { NewAppHistoryPage } from "./NewAppHistoryPage";

const here = EnvironmentId.make("here");
const hugo = { id: BotId.make("hugo"), name: "Hugo" };
const plume = { id: BotId.make("plume"), name: "Plume" };

const state = vi.hoisted(() => ({
  server: 0,
  supported: true,
  calls: [] as ReadonlyArray<unknown>,
  /** The page the server gives after the first. */
  older: null as unknown,
  cutAt: null as string | null,
  /** Null until the server has said whether the apps are cut. */
  statusKnown: true,
  pushStatus: () => {},
  refusal: null as string | null,
  asked: [] as Array<unknown>,
}));

const answers = vi.hoisted(() => async (data: (input: never) => unknown) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  // The registry outlives a test: each one reads a server of its own.
  const atom = Atom.family((key: string) =>
    Atom.make(() => AsyncResult.success(data(JSON.parse(key)[1] as never))),
  );
  return ((target: { readonly input: unknown }) =>
    atom(JSON.stringify([state.server, target.input]))) as never;
});

const history = ({ app, botId }: AppHistoryInput): AppHistory => {
  const calls = state.calls as ReadonlyArray<AppHistoryCall>;
  const shown = calls.filter(
    (call) =>
      (app === undefined || call.app === app) && (botId === undefined || call.bot.id === botId),
  );
  return {
    calls: shown,
    ...(state.older === null ? {} : { next: { at: shown.at(-1)!.at, id: shown.at(-1)!.id } }),
    bots: [...new Map(calls.map((call) => [call.bot.id, call.bot])).values()],
    apps: [...new Set(calls.flatMap((call) => call.app ?? []))],
  };
};
const change = (cutAt: string | null) => () => {
  const { refusal } = state;
  // What cannot be saved is cut all the same, until the server stops.
  if (refusal === null || cutAt !== null) {
    state.cutAt = cutAt;
    state.pushStatus();
  }
  return refusal === null
    ? AsyncResult.success({ cutAt })
    : AsyncResult.failure(
        Cause.fail(new AppAccessError({ reason: refusal as AppAccessError["reason"] })),
      );
};
/** The page tells today from yesterday, so its clock stands still when a test reads a day. */
const NOW = "2026-12-29T12:00:00.000Z";
const stoppedClock = () => {
  vi.setSystemTime(NOW);
  return { [Symbol.dispose]: () => vi.useRealTimers() };
};

const commands = {
  cut: change(NOW),
  restore: change(null),
  clear: () => {
    state.calls = [];
    return AsyncResult.success(undefined);
  },
  older: () => AsyncResult.success(state.older),
};

vi.mock(import("../../atelier/AtelierEnvironment"), async (original) => ({
  ...(await original()),
  useAtelierEnvironment: () => ({ environmentId: here, connected: [] }),
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentSessionAnswered: () => true,
  useEnvironmentScope: () => true,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { readonly label: keyof typeof commands }) =>
    async (value: { readonly input: unknown }) => {
      state.asked.push([command.label, value.input]);
      return commands[command.label]();
    }) as never,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() =>
    new Map([
      [
        here,
        {
          environment: { capabilities: { apps: true, appHistory: state.supported } },
          settings: { appsEnabled: true },
        },
      ],
    ])) as never,
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useBotsOf: () => ({
    environmentId: here,
    bots: [hugo, plume].map((bot) => ({
      ...bot,
      role: "",
      skills: [],
      picture: { kind: "face" },
    })) as unknown as ReadonlyArray<Bot>,
    loaded: true,
  }),
}));
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlState: () => ({ _tag: "Loading" }),
}));
vi.mock(import("~/state/apps"), async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const status = Atom.family((_server: number) =>
    Atom.make((get) => {
      const now = () =>
        state.statusKnown
          ? AsyncResult.success({ cutAt: state.cutAt })
          : AsyncResult.initial<{ cutAt: string | null }>(true);
      state.pushStatus = () => get.setSelf(now());
      return now();
    }),
  );
  return {
    appEnvironment: {
      catalog: await answers((): AppsCatalog => ({
        apps: ["gmail", "slack"].map((slug) => ({
          slug,
          name: slug === "gmail" ? "Gmail" : "Slack",
          description: "",
          categories: [],
        })),
      })),
      accounts: await answers((): AppAccounts => ({
        accounts: ["gmail", "gmail", "slack"].map((app, index) => ({
          id: `ca_${index}`,
          app,
          status: "connected",
          label: null,
          connectedAt: "2026-12-04T12:00:00.000Z",
          bots: [],
        })),
      })),
      history: await answers((input: AppHistoryInput) => history(input)),
      status: (() => status(state.server)) as never,
      cut: { label: "cut" },
      restore: { label: "restore" },
      clearHistory: { label: "clear" },
      olderHistory: { label: "older" },
    } as never,
  };
});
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

const call = (id: string, more: Partial<AppHistoryCall> = {}): AppHistoryCall => ({
  id,
  at: NOW,
  bot: hugo,
  app: "gmail",
  accountId: "ca_0",
  tool: { name: "GMAIL_SEND_EMAIL", title: "Send Email", kind: "write" },
  label: null,
  result: "ok",
  times: 1,
  ...more,
});
const search = call("search", {
  tool: { name: "GMAIL_FETCH_EMAILS", title: "Fetch emails", kind: "read" },
  label: { kind: "search", text: "invoice" },
});
const posted = call("posted", {
  app: "slack",
  tool: { name: "SLACK_CHAT_POST_MESSAGE", title: "Post", kind: "write" },
  label: { kind: "channel", text: "#front" },
});

const open = async (
  calls: ReadonlyArray<AppHistoryCall>,
  more: Partial<typeof state> = {},
  asked: AppHistorySearch = {},
) => {
  Object.assign(state, {
    server: state.server + 1,
    supported: true,
    calls,
    older: null,
    cutAt: null,
    statusKnown: true,
    refusal: null,
    asked: [],
    ...more,
  });
  await page.viewport(1440, 900);
  return render(
    <NewDesignFrame>
      <NewAppHistoryPage search={asked} />
    </NewDesignFrame>,
    { router: "/atelier/history" },
  );
};
const lines = (container: HTMLElement) =>
  [...container.querySelectorAll("li p")].map((line) => line.textContent);

it("says what each bot did, who asked for it, and why a call did not go through", async () => {
  using _clock = stoppedClock();
  await using screen = await open([
    search,
    posted,
    call("asked", { bot: plume, askedBy: hugo }),
    call("refused", { bot: plume, result: "refused", reason: "read-only", times: 3 }),
    call("lost", { result: "refused", reason: "not-connected" }),
    call("paused", { result: "refused", reason: "paused" }),
    call("busy", { result: "refused", reason: "busy" }),
    call("newer", { result: "refused", reason: "a-reason-of-a-newer-server" }),
    call("failed", { result: "failed" }),
    call("unsure", { result: "unsure" }),
    call("nowhere", { app: null, accountId: null, tool: null, result: "refused" }),
  ]);
  await expect.element(screen.getByRole("heading", { name: "Today" })).toBeVisible();
  expect(lines(screen.container)).toEqual([
    "Hugo searched for “invoice”",
    "Hugo wrote in #front",
    "Plume sent or published a message · asked by Hugo",
    "Plume tried to send or publish a message · 3 times · Refused: Plume only has Read.",
    "Hugo tried to send or publish a message · Refused: the app was no longer connected.",
    "Hugo tried to send or publish a message · Not sent: your Composio plan had no calls left.",
    "Hugo tried to send or publish a message · Not sent: Composio was getting too many calls at once.",
    "Hugo tried to send or publish a message · Refused.",
    "Hugo tried to send or publish a message · It did not work, but the app may have done it all the same.",
    "Hugo tried to send or publish a message · Cut short: the app may have received it.",
    "Hugo tried to use an app · Refused.",
  ]);
  // The page says what stays in the history, and for how long.
  await expect.element(screen.getByText(/it keeps the words of a search/)).toBeVisible();
});

it("cuts every app after naming them, then gives them back", async () => {
  await using screen = await open([search]);
  await userEvent.click(screen.getByRole("button", { name: "Cut all apps" }));
  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog.getByText(/lose access at once to Gmail and Slack,/)).toBeVisible();
  await expect.element(dialog.getByText(/cannot be called back/)).toBeVisible();
  await expect
    .element(dialog.getByText(/not cut, nor are the servers added by hand/))
    .toBeVisible();
  expect(state.asked).toEqual([]);
  await userEvent.click(dialog.getByRole("button", { name: "Cut" }));
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(screen.getByText(/No bot can use them\./)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Restore" }));
  await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Restore" }));
  await expect.element(screen.getByRole("button", { name: "Cut all apps" })).toBeVisible();
  await expect.element(screen.getByText(/No bot can use them\./)).not.toBeInTheDocument();
  expect(state.asked).toEqual([
    ["cut", {}],
    ["restore", {}],
  ]);
});

it("says when a cut may not outlast a restart, and when a restore did nothing", async () => {
  await using screen = await open([search], { refusal: "storage" });
  await userEvent.click(screen.getByRole("button", { name: "Cut all apps" }));
  await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Cut" }));
  await expect.element(page.getByText(/^Your apps are cut, but/)).toBeVisible();
  await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Close" }));
  await userEvent.click(screen.getByRole("button", { name: "Restore" }));
  await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Restore" }));
  await expect.element(page.getByText(/your apps are still cut/)).toBeVisible();
});

it("shows nothing that would move before it knows whether the apps are cut", async () => {
  await using screen = await open([search], {
    statusKnown: false,
    cutAt: NOW,
  });
  await expect.element(screen.getByText("Reading the history…")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Cut all apps" }))
    .not.toBeInTheDocument();
  state.statusKnown = true;
  state.pushStatus();
  await expect.element(screen.getByText(/No bot can use them\./)).toBeVisible();
  expect(lines(screen.container)).toEqual(["Hugo searched for “invoice”"]);
});

it("keeps to one bot and one app, and offers those of the whole history", async () => {
  await using screen = await open(
    [search, posted, call("p", { bot: plume })],
    {},
    { bot: hugo.id },
  );
  await expect.element(screen.getByText(/wrote in #front/)).toBeVisible();
  expect(lines(screen.container)).toHaveLength(2);
  await userEvent.click(screen.getByRole("combobox", { name: "Filter by bot" }));
  await expect.element(page.getByRole("option", { name: "Plume" })).toBeVisible();
  await userEvent.click(page.getByRole("option", { name: "All bots" }));
  expect(screen.router!.state.location.search).toEqual({});
});

it("adds the older lines under the first ones, then erases them all", async () => {
  using _clock = stoppedClock();
  const yesterday = "2026-12-28T12:00:00.000Z";
  await using screen = await open([search], {
    older: { calls: [call("old", { at: yesterday })], bots: [], apps: [] },
  });
  await userEvent.click(screen.getByRole("button", { name: "Show more" }));
  await expect.element(screen.getByRole("heading", { name: "Yesterday" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  expect(state.asked).toEqual([["older", { before: { at: search.at, id: "search" } }]]);
  expect(lines(screen.container)).toHaveLength(2);
  state.older = null;
  await userEvent.click(screen.getByRole("button", { name: "Erase the history" }));
  await expect.element(page.getByText(/still keeps which task used which account/)).toBeVisible();
  await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Erase" }));
  await expect.element(screen.getByText("The history is empty.")).toBeVisible();
});

it("says when the computer is too old to keep a history", async () => {
  await using screen = await open([search], { supported: false });
  await expect.element(screen.getByText(/too old to keep a history of apps/)).toBeVisible();
});
