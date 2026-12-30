import {
  type BotProtectionState,
  BOTS_GITHUB_ENDED,
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
  EnvironmentId,
} from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { hugo, juno, milo, protection, signedIn } from "./protection.testkit";

/** The server, as this page sees it. */
const server = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    state: null as unknown,
    failed: false,
    mayManage: true,
    appsEnabled: true,
    knows: true,
    isHere: true,
    keepsHistory: true,
    cut: null as { readonly at: string } | null,
    /** What the person asked for, and whether the server takes it. */
    sent: [] as Array<{ readonly what: string; readonly input: unknown }>,
    refuses: false,
    /** What it says once GitHub is signed out. */
    signedOut: {} as object,
    listeners,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

vi.mock(import("~/state/botProtection"), () => ({
  botProtectionEnvironment: {
    turnOn: { label: "turn-on" },
    turnOff: { label: "turn-off" },
    cancel: { label: "cancel" },
  } as never,
  useBotProtection: (() => ({
    state: useSyncExternalStore(server.subscribe, () => server.state),
    error: server.failed ? "Lost." : null,
    settled: true,
    refresh: () => void server.sent.push({ what: "refresh", input: null }),
  })) as never,
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useBotsOf: (() => ({
    loaded: true,
    bots: [
      { ...hugo, permissions: "full-access" },
      { ...juno, permissions: "auto-accept-edits" },
      { ...milo, permissions: "full-access" },
    ],
  })) as never,
}));
vi.mock(import("~/state/server"), async (original) => ({
  ...(await original()),
  serverEnvironment: {
    updateSettings: { label: "settings" },
    providerAuthState: () => null,
    startProviderAuth: { label: "sign-in" },
    completeProviderAuth: { label: "code" },
    cancelProviderAuth: { label: "cancel-sign-in" },
    logoutProviderAuth: { label: "sign-out" },
  } as never,
}));
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({ data: null, error: null })) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (({ label }: { readonly label: string } = { label: "unused" }) =>
    async ({ input }: { readonly input: unknown }) => {
      server.sent.push({ what: label, input });
      return server.refuses
        ? { _tag: "Failure" }
        : AsyncResult.success(label === "sign-out" ? server.signedOut : undefined);
    }) as never,
}));
vi.mock(import("~/state/session"), async (original) => {
  const Option = await import("effect/Option");
  return {
    ...(await original()),
    useEnvironmentScope: () => server.mayManage,
    usePreparedConnection: (() =>
      Option.some({
        target: { _tag: server.isHere ? "PrimaryConnectionTarget" : "DirectConnectionTarget" },
        httpBaseUrl: server.isHere ? "http://127.0.0.1:3773" : "https://atelier.example",
      })) as never,
  };
});
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => ({ label: "atelier-linux" })) as never,
}));
vi.mock(import("../atelier/apps/useAppsCut"), async (original) => ({
  ...(await original()),
  useKeepsAppHistory: () => server.keepsHistory,
  useAppsCut: (() => ({ cut: server.cut, loaded: true, failed: false })) as never,
}));
vi.mock(import("../settings/SettingsScopeContext"), async (original) => ({
  ...(await original()),
  useOptionalSettingsScope: () => null,
  useSettingsScope: (() => ({
    environment: {
      environmentId: EnvironmentId.make("env-a"),
      label: "atelier-linux",
      connection: { phase: "connected" },
      serverConfig: {
        settings: { appsEnabled: server.appsEnabled },
        environment: { capabilities: { apps: true, botProtection: server.knows } },
      },
    },
  })) as never,
}));

import { ProtectionSettingsPanel } from "./ProtectionSettings";

const IDLE = { step: null, failure: null, left: null, gitHubKeysLeft: [] };
type TurnOff = NonNullable<BotProtectionState["setup"]["turnOff"]>;
/** `state`, on a server that can turn protection off from here. */
const withOff = (
  state: BotProtectionState,
  turnOff: Partial<TurnOff> = {},
): BotProtectionState => ({
  ...state,
  setup: { ...state.setup, turnOff: { ...IDLE, ...turnOff } },
});
const on = (turnOff: Partial<TurnOff> = {}) => withOff(signedIn({}), turnOff);
const byCommand = (state: BotProtectionState): BotProtectionState => ({
  ...state,
  setup: { ...state.setup, turnOn: "command" },
});

const show = (state: BotProtectionState | null, given: Partial<typeof server> = {}) => {
  Object.assign(server, {
    failed: false,
    mayManage: true,
    appsEnabled: true,
    knows: true,
    isHere: true,
    keepsHistory: true,
    cut: null,
    sent: [],
    refuses: false,
    signedOut: { message: BOTS_GITHUB_ENDED, gitHubKeysLeft: [] },
    ...given,
    state,
  });
  return render(<ProtectionSettingsPanel />);
};
const says = (state: BotProtectionState) =>
  act(() => {
    server.state = state;
    for (const listener of server.listeners) listener();
  });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const title = (name: string) => page.getByRole("heading", { name, exact: true });
const dialog = () => page.getByRole("dialog");
const status = (hasText: string) => page.getByRole("status").filter({ hasText });
const APPLICATIONS = "https://github.com/settings/applications";
const TOKENS = "https://github.com/settings/personal-access-tokens";
const linksIn = (shown: { readonly element: () => Element }) =>
  [...shown.element().querySelectorAll("a")].map(({ href }) => href);
const asked = () => server.sent.map(({ what }) => what);
const press = (name: string) => userEvent.click(button(name));
const pressInDialog = (name: string) =>
  userEvent.click(dialog().getByRole("button", { name, exact: true }));

it("says since when it is on, and who works through each connection", async () => {
  await using screen = await show(on());
  await expect.element(status("On")).toBeVisible();
  await expect
    .element(screen.getByText(/^Since December 29(, 2026)?\. Your bots can only/))
    .toBeVisible();
  await expect.element(screen.getByText("Hugo and Juno", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Milo", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("All your bots, to push their work")).toBeVisible();
});

it("says that protection doesn't hold in WSL, and keeps the way to turn it off", async () => {
  await using screen = await show({
    ...on(),
    setup: { ...on().setup, holds: false, turnOn: "none" },
  });
  await expect.element(screen.getByText(/^Protection doesn’t hold in WSL/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn off" })).toBeVisible();
});

it("turns off once confirmed, follows the server, and gives focus back", async () => {
  await using _screen = await show(on());
  await press("Turn off");
  await expect.element(title("Turn protection off?")).toBeVisible();
  await expect
    .element(page.getByText(/Those in Full access can use all your apps again/))
    .toBeVisible();
  await expect.element(page.getByText(/they lose their connection to GitHub/)).toBeVisible();
  expect(asked()).toEqual([]);
  await pressInDialog("Turn off");
  expect(asked()).toEqual(["turn-off"]);
  await expect.element(title("Type this computer’s password")).toHaveFocus();
  await says(on({ step: "password" }));
  await says(on({ step: "applying" }));
  await expect.element(title("Turning protection off")).toHaveFocus();
  await expect.element(button("Cancel")).not.toBeInTheDocument();
  await says(withOff(protection()));
  await expect.element(dialog()).not.toBeInTheDocument();
  // The button that opened the window is gone: focus stays on the state.
  await expect.element(status("Off")).toHaveFocus();
  await expect.element(button("Protect my apps")).toBeVisible();
  await expect.element(page.getByText("Your bots’ connections")).not.toBeInTheDocument();
  expect(asked()).toEqual(["turn-off"]);
});

it("changes nothing when canceled, before asking or while the password is awaited", async () => {
  await using _screen = await show(on());
  await press("Turn off");
  await pressInDialog("Cancel");
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(asked()).toEqual([]);
  await expect.element(button("Turn off")).toHaveFocus();
  await press("Turn off");
  await pressInDialog("Turn off");
  await says(on({ step: "password" }));
  await pressInDialog("Cancel");
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(asked()).toEqual(["turn-off", "cancel"]);
  await says(on());
  await expect.element(status("On")).toBeVisible();
});

it("goes on turning off when its window is closed after the password", async () => {
  await using _screen = await show(on());
  await press("Turn off");
  await pressInDialog("Turn off");
  await says(on({ step: "applying" }));
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(asked()).toEqual(["turn-off"]);
  await expect.element(status("Turning protection off")).toBeVisible();
  await expect.element(button("Turn off")).not.toBeInTheDocument();
});

it.each([
  ["refused", /The password was not given.*still protected/, false],
  ["notAllowed", /did not accept that password.*still protected/, false],
  ["noAnswer", /within ten minutes.*still protected/, false],
  ["failed", /so it is still on/, true],
] as const)("after %s, says that protection is still on", async (reason, text, copies) => {
  await using _screen = await show(on());
  await press("Turn off");
  await pressInDialog("Turn off");
  const failure = { reason, detail: "exit 1: userdel", at: "2026-12-29T21:00:00.000Z" };
  await says(on({ failure }));
  await expect.element(title("Your apps are still protected")).toHaveFocus();
  await expect.element(dialog().getByText(text)).toBeVisible();
  await expect.element(page.getByText("exit 1: userdel")).not.toBeInTheDocument();
  if (copies) {
    await expect.element(button("Copy the details for support")).toBeVisible();
    await expect
      .element(dialog().getByText(/^A bot that began to work during the try/))
      .toBeVisible();
  }
  await pressInDialog("Try again");
  expect(asked()).toEqual(["turn-off", "turn-off"]);
});

it("says what is left to finish once off, in the window then on the page", async () => {
  await using _screen = await show(on());
  await press("Turn off");
  await pressInDialog("Turn off");
  const failure = {
    reason: "failed",
    detail: "exit 1: userdel",
    at: "2026-12-29T21:00:00.000Z",
  } as const;
  await says(withOff(protection(), { failure }));
  await expect.element(title("Protection is off, but not finished")).toBeVisible();
  await expect.element(dialog().getByText("yunoo protect --off")).toBeVisible();
  await expect.element(button("Try again")).not.toBeInTheDocument();
  await userEvent.click(dialog().getByRole("button", { name: "Close", exact: true }).first());
  await expect.element(page.getByText(/could not be removed whole/)).toBeVisible();
  await says(withOff(protection(), { left: "- /var/chats/hugo" }));
  await expect.element(page.getByText(/left something to look at/)).toBeVisible();
  await says(withOff(protection()));
  await expect.element(button("Copy the details")).not.toBeInTheDocument();
});

it("says once off that a GitHub key may still work, in the window then on the page", async () => {
  await using _screen = await show(on());
  await press("Turn off");
  await pressInDialog("Turn off");
  const gitHubKeysLeft = ["token"] as const;
  await says(withOff(protection(), { gitHubKeysLeft }));
  await expect.element(title("Protection is off")).toHaveFocus();
  expect(linksIn(dialog())).toEqual([TOKENS]);
  await userEvent.click(dialog().getByRole("button", { name: "Close", exact: true }).first());
  await expect.element(dialog()).not.toBeInTheDocument();
  await expect.element(page.getByText(/can’t confirm that every GitHub key/)).toBeVisible();
  expect(linksIn(page.getByText(/can’t confirm that every GitHub key/))).toEqual([TOKENS]);
  await says(withOff(protection()));
  await expect.element(page.getByText(/can’t confirm/)).not.toBeInTheDocument();
});

it("says so too when protection could not go off", async () => {
  await using _screen = await show(on());
  await press("Turn off");
  await pressInDialog("Turn off");
  const failure = { reason: "failed", detail: "", at: "2026-12-29T21:00:00.000Z" } as const;
  await says(on({ failure, gitHubKeysLeft: ["account"] }));
  await expect.element(title("Your apps are still protected")).toBeVisible();
  expect(linksIn(dialog())).toEqual([APPLICATIONS]);
  await userEvent.click(dialog().getByRole("button", { name: "Close", exact: true }).first());
  await expect
    .element(page.getByText(/could not\. A bot that began to work during the try/))
    .toBeVisible();
  await expect.element(page.getByText(/can’t confirm that every GitHub key/)).toBeVisible();
});

it("says that nothing changed when the server doesn't take it", async () => {
  await using _screen = await show(on(), { refuses: true });
  await press("Turn off");
  await pressInDialog("Turn off");
  await expect.element(page.getByRole("alert").getByText(/Nothing changed/)).toBeVisible();
});

it("gives a remote server's command, and follows what it did there", async () => {
  await using screen = await show(byCommand(withOff(protection())), { isHere: false });
  await expect.element(status("Off on this server")).toBeVisible();
  await expect.element(screen.getByText(/^Hugo and Milo work in Full access/)).toBeVisible();
  await expect.element(screen.getByText("yunoo protect", { exact: true })).toBeVisible();
  await expect.element(button("Copy the command")).toBeVisible();
  await expect.element(button("Protect my apps")).not.toBeInTheDocument();
  await says(byCommand(on()));
  await expect.element(status("On")).toBeVisible();
  await expect.element(screen.getByText(/hidden account of this server/)).toBeVisible();
  await press("Turn off");
  await expect.element(dialog().getByText("yunoo protect --off")).toBeVisible();
  await expect.element(dialog().getByText(/In a terminal on atelier-linux/)).toBeVisible();
  await says(byCommand(withOff(protection())));
  await expect.element(dialog()).not.toBeInTheDocument();
  await expect.element(status("Off on this server")).toBeVisible();
  expect(asked()).toEqual([]);
});

it("gives the command to a server that can only be turned off by it", async () => {
  // One from before turning off from the app: it says nothing about it.
  await using _screen = await show(signedIn({}));
  await press("Turn off");
  await expect.element(dialog().getByText("yunoo protect --off")).toBeVisible();
  await expect.element(dialog().getByRole("button", { name: "Turn off" })).not.toBeInTheDocument();
});

it("connects again what is missing, and says who can't work", async () => {
  const state = signedIn({ claude: "expired", codex: "notConnected", gitHub: "expired" });
  await using screen = await show(withOff(state));
  await expect
    .element(screen.getByText("Connection expired: Hugo and Juno can’t work."))
    .toBeVisible();
  await expect.element(screen.getByText("Not connected: Milo can’t work.")).toBeVisible();
  await expect.element(screen.getByText(/^Connection expired: your bots work, but/)).toBeVisible();
  await expect.element(button("Reconnect Claude")).toBeVisible();
  await expect.element(button("Reconnect GitHub")).toBeVisible();
  await press("Reconnect Claude");
  await expect.element(title("Reconnect Claude for your bots")).toBeVisible();
  await expect.element(dialog().getByRole("button", { name: "Reconnect Claude" })).toBeVisible();
  // Signing in again starts by taking the expired one away.
  const again = signedIn({ claude: "notConnected", codex: "notConnected", gitHub: "expired" });
  await says(withOff(again));
  await expect.element(title("Reconnect Claude for your bots")).toBeVisible();
  await says(withOff(state));
  await userEvent.keyboard("{Escape}");
  await press("Connect Codex");
  await expect.element(title("Connect Codex for your bots")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(button("Connect Codex")).toHaveFocus();
});

it("connects GitHub when only it is missing", async () => {
  await using _screen = await show(withOff(signedIn({ gitHub: "notConnected" })));
  await press("Connect GitHub");
  await expect.element(title("Connect GitHub for your bots")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(button("Connect GitHub")).toHaveFocus();
});

it("never calls missing what didn't answer", async () => {
  await using screen = await show(withOff(signedIn({ claude: "unknown", codex: "checking" })));
  await expect.element(screen.getByText("Not checked")).toBeVisible();
  await expect.element(screen.getByText("Checking", { exact: true })).toBeVisible();
  await expect.element(screen.getByText(/can’t work/)).not.toBeInTheDocument();
});

it("disconnects GitHub once confirmed, and says when a key may still work", async () => {
  await using _screen = await show(on());
  await press("Disconnect");
  const confirm = page.getByRole("alertdialog");
  await userEvent.click(confirm.getByRole("button", { name: "Cancel" }));
  await expect.element(confirm).not.toBeInTheDocument();
  expect(asked()).toEqual([]);
  await press("Disconnect");
  await userEvent.click(confirm.getByRole("button", { name: "Disconnect" }));
  expect(server.sent).toEqual([
    { what: "sign-out", input: { instanceId: BOTS_GITHUB_SIGN_IN_INSTANCE_ID } },
  ]);
  await expect.element(confirm).not.toBeInTheDocument();

  const message = "One key could not be ended.";
  for (const [gitHubKeysLeft, pages] of [
    [["account"], [APPLICATIONS]],
    [["token"], [TOKENS]],
    [
      ["account", "token"],
      [APPLICATIONS, TOKENS],
    ],
    // A server that only says it in words.
    [undefined, [APPLICATIONS, TOKENS]],
  ] as const) {
    server.signedOut = { message, ...(gitHubKeysLeft === undefined ? {} : { gitHubKeysLeft }) };
    await press("Disconnect");
    await userEvent.click(confirm.getByRole("button", { name: "Disconnect" }));
    await expect.element(confirm.getByText(/can’t confirm that every GitHub key/)).toBeVisible();
    expect(linksIn(confirm)).toEqual(pages);
    await userEvent.click(confirm.getByRole("button", { name: "Close", exact: true }));
  }

  server.refuses = true;
  await press("Disconnect");
  await userEvent.click(confirm.getByRole("button", { name: "Disconnect" }));
  await expect.element(confirm.getByText(/may still have access/)).toBeVisible();
});

it.each([
  ["on", on()],
  ["off", withOff(protection())],
] as const)("leads to what bots did in apps, and to cutting them, while %s", async (_, state) => {
  await using screen = await show(state);
  const links = () =>
    ["Open", "Cut", "Restore"].flatMap((name) =>
      screen
        .getByRole("link", { name, exact: true })
        .elements()
        .map((link) => [name, link.getAttribute("href")]),
    );
  await expect.element(page.getByText("Cut all apps")).toBeVisible();
  expect(links()).toEqual([
    ["Open", "/atelier/history?env=env-a"],
    ["Cut", "/atelier/history?env=env-a"],
  ]);
  expect(asked()).toEqual([]);
});

it("says that apps are cut already, and nothing of it on a server from before", async () => {
  {
    await using _screen = await show(on(), { cut: { at: "2026-12-29T21:00:00.000Z" } });
    await expect.element(page.getByText("All apps are cut")).toBeVisible();
    await expect.element(page.getByText("Restore", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Cut", { exact: true })).not.toBeInTheDocument();
  }
  await using _old = await show(on(), { keepsHistory: false });
  await expect.element(status("On")).toBeVisible();
  await expect.element(page.getByText("Your apps", { exact: true })).not.toBeInTheDocument();
});

it("says what protection doesn't cover", async () => {
  await using _screen = await show(on());
  await press("learn more");
  await expect.element(dialog().getByText(/not from each other/)).toBeVisible();
  await expect.element(dialog().getByText(/only shows what goes through Yunoo/)).toBeVisible();
  await expect.element(dialog().getByText(/only works on Linux for now/)).toBeVisible();
  await userEvent.click(dialog().getByRole("button", { name: "Close", exact: true }).first());
  await expect.element(button("learn more")).toHaveFocus();
});

it.each([
  ["an old server", { knows: false }, /atelier-linux is too old/],
  ["a device without permission", { mayManage: false }, /lacks permission/],
  ["apps turned off", { appsEnabled: false }, /Apps are turned off on atelier-linux/],
  ["a first answer still awaited", {}, /Reading the state/],
] as const)("stays whole with %s", async (_case, given, text) => {
  await using screen = await show(null, given);
  await expect.element(screen.getByText(text)).toBeVisible();
  await expect.element(title("App protection")).toBeVisible();
  await expect.element(button("Protect my apps")).not.toBeInTheDocument();
  await expect.element(button("Turn off")).not.toBeInTheDocument();
});

it("asks again when the state could not be read", async () => {
  await using _screen = await show(null, { failed: true });
  await press("Try again");
  expect(asked()).toEqual(["refresh"]);
});

it("says so where protection doesn't exist, without a button that fails", async () => {
  await using screen = await show(withOff(protection({ setup: { turnOn: "none" } })));
  await expect
    .element(screen.getByText(/Yunoo can’t protect your apps on this computer yet\./))
    .toBeVisible();
  await expect.element(button("Protect my apps")).not.toBeInTheDocument();
});

it("is told in French as in the design", async () => {
  Object.assign(server, {
    state: null,
    mayManage: true,
    appsEnabled: true,
    knows: true,
    isHere: true,
  });
  server.state = withOff(signedIn({ codex: "notConnected" }));
  await using screen = await render(<ProtectionSettingsPanel />, { locale: "fr" });
  await expect.element(status("Activée")).toBeVisible();
  await expect
    .element(screen.getByText("Pas connecté : Milo ne peut pas travailler."))
    .toBeVisible();
  await press("Désactiver");
  await expect.element(title("Désactiver la protection ?")).toBeVisible();
});
