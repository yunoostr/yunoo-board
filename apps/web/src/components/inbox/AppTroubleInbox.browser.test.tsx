import {
  type EnvironmentAppTrouble,
  type EnvironmentAppTroubles,
  readAppTroubles,
} from "@yunoo/client-runtime/state/appTroubles";
import { type AppTroubles, BotId, type EnvironmentId, type LostApp } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { NewDesignFrame } from "../../../test/newDesignFrame";
import { act, render } from "../../../test/render";
import { ToastProvider } from "../ui/toast";
import { InboxView } from "../new-design/inbox/InboxView";

const vps = vi.hoisted(() => "vps" as EnvironmentId);
const store = vi.hoisted(() => ({
  troubles: null as unknown as EnvironmentAppTroubles,
  canWrite: true,
  fails: false,
  sent: [] as Array<readonly [string, unknown]>,
}));

vi.mock(import("~/state/inbox"), async (original) => ({
  ...(await original()),
  useEnvironmentInbox: () => ({
    items: [],
    updates: [],
    done: [],
    loaded: true,
    multipleEnvironments: false,
    othersCount: 0,
    hidden: [],
  }),
  useAutomationInbox: () => ({ waiting: [], done: [], loaded: true }),
  useInboxBadgeCount: () => store.troubles.entries.length,
}));
vi.mock(import("~/state/codeWorkflows"), async (original) => ({
  ...(await original()),
  useWorkflowQuestions: () => ({ entries: [], loading: [], unread: [], stopped: [], cut: [] }),
}));
vi.mock(import("~/state/appTroubles"), async (original) => ({
  ...(await original()),
  useAppTroubles: () => store.troubles,
}));
vi.mock(import("~/state/apps"), () => ({
  appEnvironment: {
    signIns: () => Atom.make(AsyncResult.success([])),
    signIn: { label: "sign-in" },
    cancelSignIn: { label: "cancel" },
    dismissPause: { label: "dismiss" },
  } as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => store.canWrite,
  useEnvironmentScopeDenied: () => !store.canWrite,
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useEnvironmentBots: () => ({ entries: [], loaded: true, answered: [] }),
  useBotsOf: (() => ({
    environmentId: vps,
    bots: ["Hugo", "Nimbus"].map((name) => ({ id: name.toLowerCase(), name })),
    loaded: true,
  })) as never,
}));
vi.mock(import("~/state/environments"), async (original) => {
  const environment = {
    environmentId: vps,
    label: "Server",
    connection: { phase: "connected" },
    entry: { enabled: true },
    serverConfig: { environment: { capabilities: { appSignIn: true } } },
  };
  return {
    ...(await original()),
    useEnvironment: (() => environment) as never,
    useEnvironments: (() => ({ environments: [environment] })) as never,
  };
});
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { readonly label?: string }) =>
    async ({ input }: { readonly input: unknown }) => {
      store.sent.push([command.label ?? "", input]);
      return store.fails
        ? AsyncResult.failure(Cause.fail(new Error("offline")))
        : AsyncResult.success(command.label === "sign-in" ? { id: "ca_2" } : undefined);
    }) as never,
}));

const hubspot: LostApp = {
  id: "ca_1",
  app: "hubspot",
  name: "HubSpot",
  status: "expired",
  seenAt: "2026-12-21T12:00:00.000Z",
  bots: [BotId.make("hugo"), BotId.make("nimbus")],
};
const pause: AppTroubles["pause"] = {
  at: "2026-12-22T12:00:00.000Z",
  seen: false,
  apps: [
    { slug: "gmail", name: "Gmail" },
    { slug: "slack", name: "Slack" },
  ],
};
const seed = async (troubles: AppTroubles, width = 1280) => {
  store.troubles = readAppTroubles([{ environmentId: vps, troubles, hasFailed: false }]);
  store.canWrite = true;
  store.fails = false;
  store.sent = [];
  await page.viewport(width, 800);
};
const inbox = () => (
  <ToastProvider>
    <NewDesignFrame>
      <InboxView />
    </NewDesignFrame>
  </ToastProvider>
);
const row = (screen: Awaited<ReturnType<typeof render>>, id: string) =>
  screen.getByTestId(`inbox-${id}`);
const listed = (): ReadonlyArray<EnvironmentAppTrouble> => store.troubles.entries;

it("tells of a lost connection once, for all its bots, until it is signed in again", async () => {
  await seed({ lost: [hubspot], pause: null });
  await using screen = await render(inbox());
  expect(listed()).toHaveLength(1);
  await expect.element(row(screen, "app-lost:ca_1")).toBeVisible();
  await expect
    .element(screen.getByRole("heading", { name: "The connection to HubSpot has expired" }))
    .toBeVisible();
  await expect
    .element(screen.getByText("Hugo and Nimbus can no longer use it.").first())
    .toBeVisible();
  await expect.element(screen.getByText("Seen on December 21.")).toBeVisible();
  using _tab = vi.spyOn(window, "open").mockReturnValue(null);
  await userEvent.click(screen.getByRole("button", { name: "Reconnect HubSpot" }));
  expect(store.sent).toEqual([["sign-in", { app: "hubspot", replaces: "ca_1" }]]);

  // Signed in again, from here or from another device: no button is left to press.
  store.troubles = { entries: [], loading: [] };
  await act(() => screen.rerender(inbox()));
  await expect.element(screen.getByText(/This is settled/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /Reconnect/ })).not.toBeInTheDocument();
});

it("says what a used-up plan stops and what goes on, with no date, and can be put away", async () => {
  await seed({ lost: [], pause }, 390);
  await using screen = await render(inbox());
  await userEvent.click(row(screen, `apps-pause:${pause!.at}`));
  await expect
    .element(screen.getByText("Paused for all your bots: Gmail and Slack.").last())
    .toBeVisible();
  await expect
    .element(screen.getByText(/Linear, GitHub and Jira do not use Composio/))
    .toBeVisible();
  await expect.element(screen.getByText(/Composio does not give the date/)).toBeVisible();
  store.fails = true;
  await userEvent.click(screen.getByRole("button", { name: "Got it" }));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  store.fails = false;
  await userEvent.click(screen.getByRole("button", { name: "Got it" }));
  expect(store.sent.at(-1)).toEqual(["dismiss", { at: pause!.at }]);
});

it("shows a device that only reads what happened, without a button that would act", async () => {
  await seed({ lost: [hubspot], pause });
  store.canWrite = false;
  await using screen = await render(inbox());
  await userEvent.click(row(screen, "app-lost:ca_1"));
  await expect.element(screen.getByText(/This device can only read/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /Reconnect/ })).not.toBeInTheDocument();
  await userEvent.click(row(screen, `apps-pause:${pause!.at}`));
  await expect.element(screen.getByText(/Composio does not give the date/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Got it" })).not.toBeInTheDocument();
});
