import {
  BotId,
  type ComposioApps,
  ComposioKeyError,
  type ComposioSetKeyInput,
  type ComposioSetKeyResult,
  type ComposioStatus,
  EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Redacted from "effect/Redacted";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { type Locator, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { ToastProvider } from "../ui/toast";

type Answer = AsyncResult.AsyncResult<ComposioSetKeyResult, ComposioKeyError | Error>;

const server = vi.hoisted(() => ({
  status: null as unknown,
  mayManage: true,
  appsEnabled: true,
  asked: [] as Array<{
    readonly key: string;
    readonly confirmedLosing: ComposioSetKeyInput["confirmedLosing"];
    readonly signal: AbortSignal | undefined;
    readonly answer: (result: unknown) => void;
  }>,
  disconnects: [] as Array<(result: unknown) => void>,
  /** When the server saved the key it holds; undefined once it no longer answers. */
  savedAt: 1 as number | null | undefined,
  /** How many times the apps were read again after a cancellation. */
  rereads: 0,
}));

vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({ data: server.status, error: null })) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => server.mayManage,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { readonly label: string }) =>
    (value: { readonly input: ComposioSetKeyInput }, call?: { readonly signal?: AbortSignal }) =>
      new Promise((answer) => {
        if (command.label.endsWith("disconnect")) server.disconnects.push(answer);
        else if (command.label.includes("key-saved-at")) {
          if (command.label.endsWith("after-cancel")) server.rereads += 1;
          answer(
            server.savedAt === undefined
              ? AsyncResult.failure(Cause.fail(new Error("not connected")))
              : AsyncResult.success(server.savedAt),
          );
        } else {
          server.asked.push({
            key: Redacted.value(value.input.key),
            confirmedLosing: value.input.confirmedLosing,
            signal: call?.signal,
            answer,
          });
          // As the real command: a cancellation ends it here, whatever the server did.
          call?.signal?.addEventListener("abort", () =>
            answer(AsyncResult.failure(Cause.interrupt())),
          );
        }
      })) as never,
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
        environment: { capabilities: { composioKey: true } },
      },
    },
  })) as never,
}));

import { ComposioSettingsPanel } from "./ComposioSettings";

const FAKE_KEY = "ak_fakeProject01";
const LINKED: ComposioApps = {
  apps: [
    { slug: "gmail", name: "Gmail", accounts: 2, label: null },
    { slug: "slack", name: "Slack", accounts: 1, label: "atelier-nord" },
  ],
  expired: 0,
};
const status = (change: Partial<ComposioStatus> = {}): ComposioStatus => ({
  state: "connected",
  keySavedAt: Date.UTC(2026, 11, 23, 12),
  linked: LINKED,
  callsThisMonth: 1234,
  ...change,
});
const NONE = status({
  state: "none",
  keySavedAt: null,
  linked: { apps: [], expired: 0 },
  callsThisMonth: 0,
});

const panel = (key = "") => (
  <ToastProvider>
    <div key={key} data-testid="panel">
      <ComposioSettingsPanel />
    </div>
  </ToastProvider>
);
const open = (current: ComposioStatus | null, more: Partial<typeof server> = {}) => {
  Object.assign(
    server,
    { mayManage: true, appsEnabled: true, asked: [], disconnects: [], savedAt: 1, rereads: 0 },
    more,
  );
  server.status = current;
  return render(panel());
};
const button = (name: string) => page.getByRole("button", { name, exact: true });
const keyInput = () => page.getByRole("textbox", { name: "Composio key" });
const answer = (result: Answer) => act(() => server.asked.at(-1)!.answer(result));
const refuse = (reason: ComposioKeyError["reason"]) =>
  answer(AsyncResult.failure(Cause.fail(new ComposioKeyError({ reason }))));
const paste = async (key = FAKE_KEY) => {
  await userEvent.fill(keyInput(), key);
  await userEvent.keyboard("{Enter}");
};

/** Waits until the text is somewhere in it. */
const shows = (where: Locator, text: string) =>
  expect.poll(() => where.query()?.textContent ?? "").toContain(text);

it("goes from the explanation to the connected apps", async () => {
  await using _screen = await open(NONE);
  await userEvent.click(button("Connect Composio"));
  const dialog = page.getByRole("dialog");
  await shows(dialog, "Connect your apps with Composio");
  expect(dialog.element().textContent).not.toMatch(/\d/);
  await userEvent.click(button("I already have a key"));
  await expect.element(keyInput()).toHaveFocus();
  await shows(dialog, "It stays on atelier-linux");
  await expect.element(button("Check")).toBeDisabled();

  await paste();
  await shows(dialog, "Yunoo is asking Composio");
  expect(server.asked.map((call) => [call.key, call.confirmedLosing])).toEqual([[FAKE_KEY, []]]);
  await answer(AsyncResult.success({ _tag: "saved", linked: LINKED, botsHaveAccess: false }));
  await shows(dialog, "Your 2 apps are here");
  await shows(dialog, "No bot has access to them yet.");
  await shows(dialog, "Gmail2 accountsSlackatelier-nord");
});

it("offers a first app when none is connected, and never says zero", async () => {
  await using screen = await open(NONE);
  await userEvent.click(button("Connect Composio"));
  await userEvent.click(button("I already have a key"));
  await paste();
  const linked = { apps: [], expired: 0 };
  await answer(AsyncResult.success({ _tag: "saved", linked, botsHaveAccess: false }));
  const dialog = page.getByRole("dialog");
  await shows(dialog, "Composio is connected");
  expect(dialog.element().textContent).not.toContain("0");
  await userEvent.click(button("Connect a first app"));
  await expect.element(dialog).not.toBeInTheDocument();
  expect(screen.router?.state.location.href).toBe("/atelier?env=env-a&tab=apps");

  server.status = status({ linked });
  await screen.rerender(panel());
  await shows(page.getByTestId("panel"), "No app is connected yet.");
});

it("keeps the window and the typed key after a refusal, and says what to do", async () => {
  await using _screen = await open(status());
  await userEvent.click(button("Change the key"));
  const said: ReadonlyArray<readonly [ComposioKeyError["reason"], string]> = [
    ["rejected-key", "Copy it again in full."],
    ["connect-key", "Take a project key, which starts with ak_"],
    ["missing-permission", "create one with every permission"],
    ["limit", "Try again later."],
    ["unavailable", "Composio could not check the key just now. It was not saved."],
    ["file-busy", "Another program on atelier-linux"],
    ["off", "Apps are turned off on atelier-linux"],
    ["storage", "atelier-linux could not save the key"],
  ];
  for (const [reason, text] of said) {
    await paste();
    await refuse(reason);
    await shows(page.getByRole("alert"), text);
    await expect.element(keyInput()).toHaveAttribute("aria-invalid", "true");
    await expect.element(keyInput()).toHaveValue(FAKE_KEY);
    await expect.element(keyInput()).toHaveFocus();
  }
  await userEvent.type(keyInput(), "2");
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
});

it("names the bots that lose apps, and saves only once the person agrees", async () => {
  await using _screen = await open(status());
  await userEvent.click(button("Change the key"));
  await paste();
  const ask = {
    _tag: "confirm" as const,
    bots: [
      { id: BotId.make("hugo"), name: "Hugo", accountIds: ["ca_1", "ca_2"] },
      { id: BotId.make("juno"), name: "Juno", accountIds: ["ca_1"] },
    ],
  };
  await answer(AsyncResult.success(ask));
  const dialog = page.getByRole("dialog");
  await shows(dialog, "HugoJuno");
  await shows(dialog, "Nothing has changed yet.");
  await expect.element(button("Cancel")).toHaveFocus();
  await userEvent.click(button("Use this key anyway"));
  expect(server.asked.map((call) => call.confirmedLosing)).toEqual([
    [],
    [
      { botId: "hugo", accountId: "ca_1" },
      { botId: "hugo", accountId: "ca_2" },
      { botId: "juno", accountId: "ca_1" },
    ],
  ]);
  await answer(AsyncResult.success({ _tag: "saved", linked: LINKED, botsHaveAccess: true }));
  await shows(dialog, "The bots you had allowed can use them.");
});

it("stops the check when the person cancels or closes, and forgets the key once closed", async () => {
  await using _screen = await open(status());
  await userEvent.click(button("Change the key"));
  await paste();
  await userEvent.click(button("Cancel"));
  expect(server.asked[0]?.signal?.aborted).toBe(true);
  await shows(page.getByRole("dialog"), "You stopped the check. Nothing has changed.");
  expect(server.rereads).toBe(1);
  // The answer that comes too late changes nothing.
  await refuse("rejected-key");
  await expect.element(keyInput()).toHaveValue(FAKE_KEY);
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  await userEvent.keyboard("{Enter}");
  await shows(page.getByRole("dialog"), "Yunoo is asking Composio");
  await userEvent.click(button("Close"));
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(server.asked[1]?.signal?.aborted).toBe(true);
  await expect.poll(() => server.rereads).toBe(2);
  await userEvent.click(button("Change the key"));
  await expect.element(keyInput()).toHaveValue("");
  expect(document.body.textContent).not.toContain("The new key is saved");
});

const LOSING = {
  _tag: "confirm" as const,
  bots: [{ id: BotId.make("hugo"), name: "Hugo", accountIds: ["ca_1"] }],
};
it.each([
  { stop: "Cancel", confirms: false },
  { stop: "Cancel", confirms: true },
  { stop: "Close", confirms: false },
  { stop: "Close", confirms: true },
])("says the key is saved when $stop came after the save ($confirms)", async (scenario) => {
  await using _screen = await open(status());
  await userEvent.click(button("Change the key"));
  await paste();
  await expect.poll(() => server.asked.length).toBe(1);
  if (scenario.confirms) {
    await answer(AsyncResult.success(LOSING));
    await userEvent.click(button("Use this key anyway"));
    await expect.poll(() => server.asked.length).toBe(2);
  }
  // The server saved the key; its answer had not come when the person stopped.
  server.savedAt = 2;
  await userEvent.click(button(scenario.stop));
  const dialog = page.getByRole("dialog", { name: "The new key is saved" });
  if (scenario.stop === "Cancel") {
    await shows(dialog, "It was saved just before you stopped.");
    await expect.element(button("See my apps")).toHaveFocus();
  } else {
    await expect.element(page.getByText("The new key is saved")).toBeVisible();
    await expect.element(button("Check")).not.toBeInTheDocument();
  }
  expect(server.rereads).toBe(1);
});

it("does not claim to know when the server no longer answers after a cancellation", async () => {
  await using _screen = await open(status());
  await userEvent.click(button("Change the key"));
  await paste();
  await expect.poll(() => server.asked.length).toBe(1);
  server.savedAt = undefined;
  await userEvent.click(button("Cancel"));
  await shows(page.getByRole("alert"), "The key may be saved");
});

it("says where the connection stands", async () => {
  await using screen = await open(status());
  const says = async (current: ComposioStatus, ...texts: ReadonlyArray<string>) => {
    server.status = current;
    await screen.rerender(panel(JSON.stringify(current)));
    for (const text of texts) await shows(page.getByTestId("panel"), text);
  };
  await says(
    status(),
    "Connected",
    "2 apps, 3 accounts. Key saved on atelier-linux on December 23, 2026.",
    "Gmail and Slack",
    "1,234",
  );
  await says(status({ state: "stale" }), "No answer from Composio", "could not read your apps");
  await says(status({ state: "rejected-key" }), "Key refused", "until you change it");
  await says(status({ state: "missing-permission" }), "Key without the permissions it needs");
  await says(
    status({ state: "unreadable", linked: { apps: [], expired: 0 }, keySavedAt: null }),
    "Key unreadable",
    "atelier-linux could not read its key file",
  );
  await says(
    status({ linked: { apps: LINKED.apps.slice(1), expired: 2 } }),
    "1 app, 1 account. 2 accounts need a new sign-in.",
  );
  await says(status({ linked: { apps: [], expired: 1 } }), "One account needs a new sign-in.");
  expect(screen.container.textContent).not.toContain("No app is connected yet.");
  await says(status({ callsThisMonth: null }), "Could not be counted");
});

it("shows the state without the buttons to a device that may not manage the key", async () => {
  await using _screen = await open(status(), { mayManage: false });
  await shows(page.getByTestId("panel"), "Connected");
  await expect.element(button("Change the key")).not.toBeInTheDocument();
  await expect.element(button("Disconnect")).not.toBeInTheDocument();
});

it("shows nothing of the key where apps are off", async () => {
  await using _screen = await open(status(), { appsEnabled: false });
  await shows(
    page.getByTestId("panel"),
    "Apps are turned off on atelier-linux. Turn them on in Labs.",
  );
  await expect.element(button("Change the key")).not.toBeInTheDocument();
});

it("says what a disconnection stops and keeps, and does it once", async () => {
  await using _screen = await open(status());
  await userEvent.click(button("Disconnect"));
  const dialog = page.getByRole("alertdialog");
  await shows(dialog, "Gmail and Slack leave the Atelier and your bots' tools.");
  await shows(dialog, "Your accounts stay at Composio");
  const confirm = dialog.getByRole("button", { name: "Disconnect" });
  await userEvent.click(confirm);
  await expect.element(confirm).toBeDisabled();
  expect(server.disconnects).toHaveLength(1);
  await act(() => server.disconnects[0]!(AsyncResult.failure(Cause.fail(new Error("cut")))));
  await shows(page.getByRole("alert"), "did not confirm");
  await userEvent.click(confirm);
  await act(() => server.disconnects[1]!(AsyncResult.success(undefined)));
  await expect.element(dialog).not.toBeInTheDocument();
});
