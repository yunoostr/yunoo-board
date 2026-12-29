import {
  type AppAccounts,
  type Bot,
  BotId,
  EnvironmentId,
  type IssueTrackerConnectionList,
  type SourceControlDiscoveryResult,
} from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { BotAppsRow } from "./BotAppsRow";

const here = EnvironmentId.make("here");
const lea = BotId.make("lea");
const bot = { id: lea, name: "Lea", skills: [], picture: { kind: "face" } } as unknown as Bot;

type Answer<A> = A | "failed" | "reading";
const state = vi.hoisted(() => ({
  capable: true,
  enabled: true,
  scope: "granted" as "granted" | "denied" | "unknown",
  accounts: { accounts: [] } as unknown,
  trackers: { trackers: [] } as unknown,
  server: 0,
  asked: [] as Array<string>,
}));

const answers = vi.hoisted(() => async (name: string, data: () => unknown) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  // The registry outlives a test: each one reads a server of its own.
  const atom = Atom.family((_server: number) =>
    Atom.make(() => {
      state.asked.push(name);
      const answer = data();
      return answer === "reading"
        ? AsyncResult.initial(true)
        : answer === "failed"
          ? AsyncResult.failure(Cause.fail(new Error("No answer.")))
          : AsyncResult.success(answer);
    }),
  );
  return (() => atom(state.server)) as never;
});

vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => state.scope === "granted",
  useEnvironmentScopeDenied: () => state.scope === "denied",
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() =>
    new Map([
      [
        here,
        {
          environment: { capabilities: state.capable ? { apps: true } : {} },
          settings: { appsEnabled: state.enabled },
        },
      ],
    ])) as never,
}));
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlState: () => ({ _tag: "Loading" }),
}));
vi.mock(import("~/state/apps"), async () => ({
  appEnvironment: {
    catalog: await answers("catalog", () => ({ apps: [] })),
    accounts: await answers("accounts", () => state.accounts),
  } as never,
}));
vi.mock(import("~/state/issueTrackers"), async () => ({
  issueTrackerEnvironment: {
    connections: await answers("trackers", () => state.trackers),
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

const open = (
  changes: Partial<Omit<typeof state, "accounts" | "trackers">> & {
    readonly accounts?: Answer<AppAccounts>;
    readonly trackers?: Answer<IssueTrackerConnectionList>;
  },
) => {
  Object.assign(
    state,
    {
      capable: true,
      enabled: true,
      scope: "granted",
      accounts: { accounts: [] },
      trackers: { trackers: [] },
      server: state.server + 1,
      asked: [],
    },
    changes,
  );
  return render(<BotAppsRow environmentId={here} bot={bot} />, { router: "/" });
};

const gmail = (bots: AppAccounts["accounts"][number]["bots"]): AppAccounts => ({
  accounts: [
    {
      id: "a1",
      app: "gmail",
      status: "connected",
      label: null,
      connectedAt: "2026-12-04T09:00:00.000Z",
      bots,
    },
  ],
});
const linear = {
  trackers: [{ tracker: "linear", connected: true, account: "Lea", scopes: [] }],
  bindings: {},
} as unknown as IssueTrackerConnectionList;

it.each([
  ["the setting is off", { enabled: false }],
  ["the server does not know apps", { capable: false }],
])("shows nothing and asks nothing when %s", async (_, changes) => {
  await using screen = await open(changes);
  expect(screen.container.textContent).toBe("");
  expect(state.asked).toEqual([]);
});

it("shows each app of the bot with its level, those of every bot among them", async () => {
  await using screen = await open({
    accounts: gmail([{ id: lea, access: "read" }]),
    trackers: linear,
  });
  const lines = screen.getByRole("listitem");
  await expect.element(lines.filter({ hasText: "Gmail" })).toHaveTextContent("GmailRead");
  await expect
    .element(lines.filter({ hasText: "Linear" }))
    .toHaveTextContent("LinearRead and write");
});

it("tells two accounts of the same name apart, as the app's page does", async () => {
  const [first] = gmail([]).accounts;
  const team = { ...first!, label: "team@example.com" };
  await using screen = await open({
    accounts: {
      accounts: [
        {
          ...team,
          id: "a2",
          connectedAt: "2026-12-12T09:00:00.000Z",
          bots: [{ id: lea, access: "write" }],
        },
        { ...team, bots: [{ id: lea, access: "read" }] },
      ],
    },
  });
  await expect.element(screen.getByText("team@example.com (2)")).toBeVisible();
  expect(
    screen
      .getByRole("listitem")
      .elements()
      .map((line) => line.textContent),
  ).toEqual(["Gmail team@example.com (1)Read", "Gmail team@example.com (2)Read and write"]);
});

it("says in a sentence that a bot has no app, and opens the Atelier on this bot", async () => {
  await using screen = await open({
    accounts: gmail([{ id: BotId.make("hugo"), access: "read" }]),
  });
  await expect.element(screen.getByText("Lea has no app yet.")).toBeVisible();
  await screen.getByRole("button", { name: "Give an app" }).click();
  await expect
    .poll(() => screen.router?.state.location)
    .toMatchObject({ pathname: "/atelier", search: { bot: "lea", env: "here", tab: "apps" } });
});

it.each([
  ["the apps cannot be read", { accounts: "failed" as const }],
  ["Composio does not answer", { accounts: { accounts: [], problem: "unavailable" as const } }],
  ["the trackers cannot be read", { trackers: "failed" as const }],
])("does not say that the bot has no app when %s", async (_, changes) => {
  await using screen = await open(changes);
  await expect.element(screen.getByText("Their apps could not be read.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect.element(screen.getByText("Lea has no app yet.")).not.toBeInTheDocument();
});

it("keeps what it knows when a part cannot be read, and says so", async () => {
  await using screen = await open({
    accounts: gmail([{ id: lea, access: "write" }]),
    trackers: "failed",
  });
  await expect.element(screen.getByText("Gmail")).toBeVisible();
  await expect.element(screen.getByText("This list may be out of date.")).toBeVisible();
});

it("leaves out the button and the list on a device without the right to them", async () => {
  await using screen = await open({ scope: "denied" });
  await expect
    .element(screen.getByText("This device is not allowed to see the apps of your bots."))
    .toBeVisible();
  await expect.element(screen.getByRole("button")).not.toBeInTheDocument();
  expect(state.asked).toEqual([]);
});

it("takes the same height while it reads as with one app or none", async () => {
  const heightOf = async (changes: Parameters<typeof open>[0], text: string) => {
    await using screen = await open(changes);
    await expect.element(screen.getByText(text)).toBeVisible();
    return screen.container.getBoundingClientRect().height;
  };
  const reading = await heightOf({ accounts: "reading" }, "Reading their apps…");
  expect(await heightOf({ scope: "unknown" }, "Reading their apps…")).toBe(reading);
  expect(await heightOf({}, "Lea has no app yet.")).toBe(reading);
  expect(await heightOf({ accounts: gmail([{ id: lea, access: "read" }]) }, "Gmail")).toBe(reading);
});
