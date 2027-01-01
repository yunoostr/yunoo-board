import {
  type Bot,
  type BotId,
  type BotSecret,
  BotSecretBotUnavailableError,
  BotSecretChangedError,
  type BotSecretCreateInput,
  type BotSecretEffects,
  type BotSecretId,
  BotSecretNameInvalidError,
  BotSecretNameReservedError,
  BotSecretNameTakenError,
  BotSecretNotFoundError,
  BotSecretStorageError,
  type BotSecretUpdateInput,
  BotSecretValueInvalidError,
  BotSecretValueTooShortError,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Redacted from "effect/Redacted";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { type Locator, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { ToastProvider } from "../ui/toast";

await page.viewport(1100, 900);

const MAC = "mac" as EnvironmentId;
const VPS = "vps" as EnvironmentId;
const MADE = "2026-12-10T00:00:00.000Z";

const bot = (id: string, name: string): Bot => ({
  id: id as BotId,
  name,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: MADE,
  updatedAt: MADE,
});
const COLETTE = bot("colette", "Colette");
const FELIX = bot("felix", "Félix");
const NOUR = bot("nour", "Nour");
const INES = bot("ines", "Inès");
const TEAM = [COLETTE, FELIX, INES, NOUR];

const some = (...bots: ReadonlyArray<Bot>): BotSecret["access"] => ({
  type: "some",
  bots: bots.map(({ id, createdAt }) => ({ id, since: createdAt })),
});
const key = (name: string, change: Partial<BotSecret> = {}): BotSecret => ({
  id: name.toLowerCase() as BotSecretId,
  name,
  description: "",
  access: { type: "all" },
  version: 1,
  createdAt: MADE,
  valueChangedAt: MADE,
  value: "kept",
  overriddenFor: [],
  ...change,
});
const SHOP = key("SHOP_API_KEY", { description: "Reads orders", access: some(FELIX) });
const WRITER = key("WRITER_API_KEY", { description: "Writes shop texts" });
const PHOTOS = key("PHOTO_KEY", { access: some(COLETTE, FELIX, INES, NOUR) });
const SPARE = key("SPARE_KEY", { access: { type: "none" } });

type View =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly retry: () => void }
  | { readonly kind: "ready"; readonly secrets: ReadonlyArray<BotSecret> };
type Sent = {
  readonly action: string;
  readonly input: BotSecretCreateInput | BotSecretUpdateInput;
  readonly answer: (result: unknown) => void;
};
interface Machine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly phase: string;
  readonly keeps: boolean | null;
  readonly enabled?: boolean;
}

const server = vi.hoisted(() => ({
  view: { kind: "loading" } as unknown,
  mayManage: true,
  denied: false,
  machines: [] as ReadonlyArray<unknown>,
  sent: [] as Array<unknown>,
}));

// The list as its query gives it: null before the atom is asked for, or answers.
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((atom: object | null) => {
    const view = server.view as View;
    const given = { data: null, error: null, isPending: true, refresh: () => {} };
    if (atom === null || view.kind === "loading") return given;
    return view.kind === "failed"
      ? { ...given, isPending: false, data: { _tag: "unreadable" }, refresh: view.retry }
      : { ...given, isPending: false, data: { _tag: "ready", secrets: view.secrets } };
  }) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => server.mayManage,
  useEnvironmentScopeDenied: () => server.denied,
  useEnvironmentSessionAnswered: () => true,
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useEnvironmentBots: () => ({
    entries: TEAM.map((entry) => ({ environmentId: MAC, bot: entry })),
    loaded: true,
    answered: [MAC],
  }),
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: () =>
    new Map([[MAC, { environment: { capabilities: { botSecrets: true } } }]]) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { readonly label: string }) =>
    ({ input }: { readonly input: unknown }) =>
      new Promise((answer) => {
        server.sent.push({ action: command.label.split(":").at(-1), input, answer });
      })) as never,
}));
vi.mock(import("../settings/SettingsScopeContext"), async (original) => ({
  ...(await original()),
  useOptionalSettingsScope: () => null,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    isReady: true,
    environments: (server.machines as ReadonlyArray<Machine>).map((machine) => ({
      entry: { enabled: machine.enabled !== false },
      environmentId: machine.environmentId,
      label: machine.label,
      displayUrl: null,
      connection: { phase: machine.phase },
      serverConfig:
        machine.keeps === null
          ? null
          : // A server from before the vault says nothing of it.
            { environment: { capabilities: machine.keeps ? { botSecrets: true } : {} } },
    })),
  })) as never,
}));

import { BotSecretsSection } from "./BotSecretsSection";
import { VaultSettingsPanel } from "./VaultSettings";

const HERE: Machine = { environmentId: MAC, label: "This Mac", phase: "connected", keeps: true };
const keys = (...secrets: ReadonlyArray<BotSecret>): View => ({ kind: "ready", secrets });

const vault = () => (
  <ToastProvider>
    <VaultSettingsPanel />
  </ToastProvider>
);
const botPage = (shown: Bot) => (
  <ToastProvider>
    <BotSecretsSection environmentId={MAC} bot={shown} />
  </ToastProvider>
);
interface Given {
  readonly machines?: ReadonlyArray<Machine>;
  readonly mayManage?: boolean;
  readonly denied?: boolean;
  readonly locale?: string;
}
const set = (view: View, { machines = [HERE], mayManage = true, denied = false }: Given = {}) =>
  Object.assign(server, { view, machines, mayManage, denied, sent: [] });
const open = (view: View, given: Given = {}) => {
  set(view, given);
  return render(vault(), given.locale === undefined ? {} : { locale: given.locale });
};

const button = (name: string | RegExp) =>
  page.getByRole("button", typeof name === "string" ? { name, exact: true } : { name });
const field = (name: string | RegExp) => page.getByRole("textbox", { name });
// By name: a toast is a dialog too.
const dialog = () => page.getByRole("dialog", { name: /^(Add a|Edit) key/ });
const sent = () => server.sent as Array<Sent>;
const answer = (result: unknown) => act(() => sent().at(-1)!.answer(result));
const refuse = (error: Error) => answer(AsyncResult.failure(Cause.fail(error)));
const NOTHING: BotSecretEffects = { added: [], replaced: [], removed: [] };
const saved = (effects: Partial<BotSecretEffects> = {}) =>
  AsyncResult.success({ _tag: "saved", secret: SHOP, effects: { ...NOTHING, ...effects } });
const shows = (where: Locator, text: string) =>
  expect.poll(() => where.query()?.textContent ?? "").toContain(text);
const reads = (screen: { readonly container: HTMLElement }, text: string) =>
  expect.poll(() => screen.container.textContent).toContain(text);
/** What was sent, its value in clear. */
const inputs = () =>
  sent().map(({ action, input }) => {
    const value = "value" in input && input.value !== undefined ? input.value : null;
    return {
      action,
      ...input,
      ...(value === null ? {} : { value: Redacted.value(value) }),
    };
  });

it("lists the keys with who gets them, and never a value", async () => {
  await using screen = await open(keys(PHOTOS, SHOP, SPARE, WRITER));
  const rows = screen.container.querySelectorAll('[data-slot="settings-group"] > button');
  expect([...rows].map((row) => row.textContent)).toEqual([
    "PHOTO_KEY+1",
    "SHOP_API_KEYReads orders",
    "SPARE_KEYNo bot",
    "WRITER_API_KEYWrites shop textsAll bots",
  ]);
  await expect
    .element(screen.getByRole("img", { name: "Colette, Félix, Inès, and Nour" }))
    .toBeInTheDocument();
  await userEvent.click(button(/SHOP_API_KEY/));
  await expect.element(field("Value")).toHaveValue("");
  await expect
    .element(field("Value"))
    .toHaveAttribute("placeholder", "Stored secret, enter a new value to replace");
});

it("names a bot the server cannot read by its id, wherever it has a key", async () => {
  const lost = bot("lost-bot", "");
  const alone = key("LOST_KEY", { access: some(lost) });
  const shared = key("SHARED_KEY", { access: some(FELIX, lost) });
  await using screen = await open(keys(alone, shared));
  await reads(screen, "LOST_KEYlost-botSHARED_KEY+1");
  await expect.element(screen.getByRole("img", { name: "Félix and lost-bot" })).toBeInTheDocument();
  await userEvent.click(button(/SHARED_KEY/));
  await userEvent.click(page.getByRole("checkbox", { name: "lost-bot" }));
  await userEvent.click(button("Save"));
  expect(inputs()).toMatchObject([{ action: "update", access: some(FELIX) }]);
  await answer(AsyncResult.success({ _tag: "confirm", removing: [lost.id] }));
  await shows(page.getByRole("alertdialog"), "Remove access for lost-bot?");
});

it("adds a key only once the person chose who gets it", async () => {
  await using _screen = await open(keys());
  await userEvent.click(button("Add key"));
  await expect.element(field("Name")).toHaveFocus();
  await userEvent.type(field("Name"), "news-letter key");
  await expect.element(field("Name")).toHaveValue("NEWS_LETTER_KEY");
  await userEvent.type(field("Value"), "made-up-0001");
  await userEvent.type(field(/What it is for/), "Sends the newsletter");
  const submit = dialog().getByRole("button", { name: "Add key" });
  await expect.element(submit).toBeDisabled();
  await userEvent.click(button("Some bots"));
  await shows(dialog(), "No bot gets the key. It stays in the vault.");
  await expect.element(submit).toBeEnabled();
  await userEvent.click(page.getByRole("checkbox", { name: "Colette" }));
  await userEvent.click(page.getByRole("checkbox", { name: "Nour" }));
  await shows(dialog(), "Yunoo gives the key to these bots, and they can read it.");
  await userEvent.click(submit);
  expect(inputs()).toEqual([
    {
      action: "create",
      name: "NEWS_LETTER_KEY",
      description: "Sends the newsletter",
      value: "made-up-0001",
      access: some(COLETTE, NOUR),
    },
  ]);
  // Nothing closes it while the server answers, and nothing is sent twice.
  await userEvent.keyboard("{Escape}");
  await expect.element(submit).toBeDisabled();
  await answer(saved({ added: [COLETTE.id, NOUR.id] }));
  await expect.element(dialog()).not.toBeInTheDocument();
  await expect
    .element(page.getByText("Key added. It counts from each bot's next message."))
    .toBeInTheDocument();
});

it("writes capitals without moving the cursor", async () => {
  await using _screen = await open(keys());
  await userEvent.click(button("Add key"));
  await userEvent.type(field("Name"), "shopkey");
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}-new-");
  await expect.element(field("Name")).toHaveValue("SHOP_NEW_KEY");
});

const paste = async (into: Locator, text: string) => {
  await userEvent.click(into);
  const data = new DataTransfer();
  data.setData("text", text);
  await act(() => {
    into
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
  });
};

/** Who writes the text: the form, or the browser as it does for any field. */
const drop = async (into: Locator, text: string) => {
  const data = new DataTransfer();
  data.setData("text", text);
  const event = new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
  await act(() => void into.element().dispatchEvent(event));
  return event.defaultPrevented ? "taken" : "left to the field";
};

it("splits a pasted NAME=value, and keeps the lines of a pasted value", async () => {
  await using _screen = await open(keys());
  await userEvent.click(button("Add key"));
  await paste(field("Name"), 'export shop_key="made-up-0002"');
  await expect.element(field("Name")).toHaveValue("SHOP_KEY");
  await expect.element(field("Value")).toHaveValue("made-up-0002");
  await userEvent.clear(field("Value"));
  await paste(field("Value"), "-----BEGIN-----\r\nmade up\r\n");
  await userEvent.click(button("All bots"));
  await userEvent.click(dialog().getByRole("button", { name: "Add key" }));
  expect(inputs()[0]).toMatchObject({
    name: "SHOP_KEY",
    value: "-----BEGIN-----\nmade up",
    access: { type: "all" },
  });
});

it("never shows a value pasted or dropped in the name", async () => {
  await using _screen = await open(keys());
  await userEvent.click(button("Add key"));
  await userEvent.fill(field("Name"), "OLD_KEY");
  await paste(field("Name"), "- SHOP_KEY=made-up-0007");
  await shows(page.getByRole("alert"), "Paste one key at a time, as NAME=value.");
  await expect.element(field("Name")).toHaveValue("OLD_KEY");
  await expect.element(field("Name")).toHaveAttribute("aria-invalid", "true");
  await userEvent.type(field("Value"), "a");
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();

  expect(await drop(field("Name"), "A_KEY=made-up-0008\nB_KEY=made-up-0009")).toBe("taken");
  await shows(page.getByRole("alert"), "Paste one key at a time");
  await expect.element(field("Name")).toHaveValue("OLD_KEY");
  await expect.element(field("Value")).toHaveValue("a");

  expect(await drop(field("Name"), 'shop-key="line 1\nline 2" # prod')).toBe("taken");
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  await expect.element(field("Name")).toHaveValue("SHOP_KEY");
  await userEvent.click(button("All bots"));
  await userEvent.click(dialog().getByRole("button", { name: "Add key" }));
  expect(inputs()[0]).toMatchObject({ name: "SHOP_KEY", value: "line 1\nline 2" });
  expect(await drop(field("Name"), "SHOP_KEY")).toBe("left to the field");
});

it("changes only what was edited, and nothing on Cancel", async () => {
  await using _screen = await open(keys(SHOP));
  await userEvent.click(button(/SHOP_API_KEY/));
  await userEvent.fill(field("Value"), "made-up-0003");
  await userEvent.click(page.getByRole("checkbox", { name: "Nour" }));
  await userEvent.click(button("Cancel"));
  await expect.element(dialog()).not.toBeInTheDocument();

  await userEvent.click(button(/SHOP_API_KEY/));
  await expect.element(field("Value")).toHaveValue("");
  await expect
    .element(page.getByRole("checkbox", { name: "Nour" }))
    .toHaveAttribute("aria-checked", "false");
  await userEvent.click(button("Save"));
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(sent()).toEqual([]);

  await userEvent.click(button(/SHOP_API_KEY/));
  await userEvent.fill(field("Value"), "made-up-0003");
  await userEvent.click(button("Save"));
  expect(inputs()).toEqual([
    {
      action: "update",
      id: SHOP.id,
      version: 1,
      value: "made-up-0003",
      confirmedRemoving: [],
    },
  ]);
  await answer(saved());
  await expect.element(page.getByText("Key saved.", { exact: true })).toBeInTheDocument();
});

it("asks before bots lose a key, and saves once the person agrees", async () => {
  await using _screen = await open(keys(PHOTOS));
  await userEvent.click(button(/PHOTO_KEY/));
  await userEvent.click(page.getByRole("checkbox", { name: "Colette" }));
  await userEvent.click(page.getByRole("checkbox", { name: "Nour" }));
  await userEvent.click(button("Save"));
  const ask = AsyncResult.success({ _tag: "confirm", removing: [COLETTE.id, NOUR.id] });
  await answer(ask);
  const alert = page.getByRole("alertdialog");
  await shows(alert, "Remove access for Colette and Nour?");
  await shows(alert, "A bot may have kept it");
  await userEvent.click(alert.getByRole("button", { name: "Cancel" }));
  await expect.element(alert).not.toBeInTheDocument();
  // Back on the form, as it was.
  await expect
    .element(page.getByRole("checkbox", { name: "Nour" }))
    .toHaveAttribute("aria-checked", "false");

  await userEvent.click(button("Save"));
  await answer(ask);
  await userEvent.click(alert.getByRole("button", { name: "Remove access" }));
  expect(inputs().map((input) => "confirmedRemoving" in input && input.confirmedRemoving)).toEqual([
    [],
    [],
    [COLETTE.id, NOUR.id],
  ]);
  await answer(saved({ removed: [COLETTE.id, NOUR.id] }));
  await expect.element(dialog()).not.toBeInTheDocument();
});

it("says what a new name does to the bots that keep the key", async () => {
  await using _screen = await open(keys(SHOP));
  await userEvent.click(button(/SHOP_API_KEY/));
  await userEvent.fill(field("Name"), "STORE_API_KEY");
  await userEvent.click(button("Save"));
  await answer(AsyncResult.success({ _tag: "confirm", removing: [FELIX.id] }));
  const alert = page.getByRole("alertdialog");
  await shows(alert, "Rename SHOP_API_KEY?");
  await shows(
    alert,
    "The key no longer reaches Félix as SHOP_API_KEY, and background work that uses it stops.",
  );
  expect(alert.element().textContent).not.toContain("Remove access");
});

it("asks in the language of the app", async () => {
  await using _screen = await open(keys(PHOTOS), { locale: "fr" });
  await userEvent.click(button(/PHOTO_KEY/));
  await userEvent.click(page.getByRole("checkbox", { name: "Colette" }));
  await userEvent.click(button("Enregistrer"));
  await answer(AsyncResult.success({ _tag: "confirm", removing: [COLETTE.id] }));
  const alert = page.getByRole("alertdialog");
  await shows(alert, "Retirer l'accès à Colette ?");
  await shows(alert, "Un bot a pu la garder : pour la couper pour de bon");
});

it("asks before it deletes a key", async () => {
  await using _screen = await open(keys(SHOP));
  await userEvent.click(button(/SHOP_API_KEY/));
  await userEvent.click(button("Delete key"));
  const alert = page.getByRole("alertdialog");
  await shows(alert, "Delete SHOP_API_KEY?");
  await userEvent.click(alert.getByRole("button", { name: "Cancel" }));
  await expect.element(alert).not.toBeInTheDocument();
  expect(sent()).toEqual([]);
  await userEvent.click(button("Delete key"));
  await userEvent.click(alert.getByRole("button", { name: "Delete key" }));
  expect(inputs()).toEqual([{ action: "delete", id: SHOP.id, version: 1 }]);
  await answer(AsyncResult.success({ effects: NOTHING }));
  await expect.element(dialog()).not.toBeInTheDocument();
});

it("says each refusal where it belongs, and keeps what was typed", async () => {
  await using _screen = await open(keys(SHOP));
  await userEvent.click(button("Add key"));
  await userEvent.fill(field("Name"), "NEW_KEY");
  await userEvent.fill(field("Value"), "made-up");
  await userEvent.click(button("All bots"));
  const submit = dialog().getByRole("button", { name: "Add key" });
  const said: ReadonlyArray<readonly [Error, string, string | null, boolean]> = [
    [new BotSecretNameInvalidError(), "start with a letter", "Name", false],
    [new BotSecretNameReservedError({ kind: "system" }), "already uses this name", "Name", false],
    [new BotSecretValueTooShortError(), "At least 8 characters.", "Value", false],
    [
      new BotSecretValueInvalidError({ reason: "too-long" }),
      "At most 16,384 characters.",
      "Value",
      false,
    ],
    [
      new BotSecretValueInvalidError({ reason: "control-character" }),
      "are not allowed",
      "Value",
      false,
    ],
    [
      new BotSecretBotUnavailableError({ botId: NOUR.id, reason: "unreadable" }),
      "The server cannot read Nour right now.",
      null,
      true,
    ],
    [new BotSecretStorageError({ reason: "busy" }), "Try again.", null, true],
    [new Error("socket closed"), "The server did not confirm.", null, true],
  ];
  for (const [error, text, where, canRetry] of said) {
    // Any edit takes the last refusal away.
    await userEvent.type(field(/What it is for/), ".");
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    await userEvent.click(submit);
    await refuse(error);
    await shows(page.getByRole("alert"), text);
    for (const name of ["Name", "Value"]) {
      await expect.element(field(name)).toHaveAttribute("aria-invalid", String(name === where));
    }
    await expect.element(submit)[canRetry ? "toBeEnabled" : "toBeDisabled"]();
    await expect.element(field("Value")).toHaveValue("made-up");
  }
});

it("opens the key that already has the name", async () => {
  await using _screen = await open(keys(SHOP, WRITER));
  await userEvent.click(button("Add key"));
  await userEvent.fill(field("Name"), "SHOP_API_KEY");
  await userEvent.fill(field("Value"), "made-up-0004");
  await userEvent.click(button("Some bots"));
  await userEvent.click(page.getByRole("checkbox", { name: "Félix" }));
  await userEvent.click(dialog().getByRole("button", { name: "Add key" }));
  await refuse(
    new BotSecretNameTakenError({ secretId: "unlisted" as BotSecretId, botId: "ghost" as BotId }),
  );
  await shows(page.getByRole("alert"), "ghost already gets a key with this name.");
  await expect.element(button("Edit that key")).not.toBeInTheDocument();
  await userEvent.type(field(/What it is for/), ".");
  await userEvent.click(dialog().getByRole("button", { name: "Add key" }));
  await refuse(new BotSecretNameTakenError({ secretId: SHOP.id, botId: FELIX.id }));
  await shows(page.getByRole("alert"), "Félix already gets a key with this name.");
  await userEvent.click(button("Edit that key"));
  await expect.element(dialog().getByRole("heading", { name: "Edit key" })).toBeInTheDocument();
  await expect.element(field("Name")).toHaveFocus();
  await expect.element(field("Value")).toHaveValue("");
  await expect.element(field(/What it is for/)).toHaveValue("Reads orders");
});

it("shows a change made elsewhere, without losing what was typed", async () => {
  await using screen = await open(keys(SHOP));
  await userEvent.click(button(/SHOP_API_KEY/));
  await userEvent.fill(field("Value"), "made-up-0005");
  await userEvent.click(button("Save"));
  await refuse(new BotSecretChangedError());
  await shows(page.getByRole("alert"), "What you typed is still here");

  set(keys({ ...SHOP, version: 2, description: "Reads and ships orders", access: some(NOUR) }));
  await screen.rerender(vault());
  await expect.element(field("Value")).toHaveValue("made-up-0005");
  await expect.element(field(/What it is for/)).toHaveValue("Reads and ships orders");
  await expect
    .element(page.getByRole("checkbox", { name: "Nour" }))
    .toHaveAttribute("aria-checked", "true");
  await userEvent.click(button("Save"));
  expect(inputs()).toEqual([
    { action: "update", id: SHOP.id, version: 2, value: "made-up-0005", confirmedRemoving: [] },
  ]);
  await refuse(new BotSecretNotFoundError());
  set(keys());
  await screen.rerender(vault());
  await shows(page.getByRole("alert"), "This key no longer exists.");
  await expect.element(button("Save")).toBeDisabled();
  await expect.element(button("Delete key")).not.toBeInTheDocument();
});

it("does not speak of what was typed when a key changed before it was deleted", async () => {
  await using screen = await open(keys(SHOP));
  await userEvent.click(button(/SHOP_API_KEY/));
  // Typed and not saved: the change that comes next has it to keep.
  await userEvent.fill(field("Value"), "made-up-0010");
  await userEvent.click(button("Delete key"));
  await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Delete key" }));
  await refuse(new BotSecretChangedError());
  const said = "This key changed in the meantime. Check it before you delete it.";
  await shows(page.getByRole("alert"), said);
  set(keys({ ...SHOP, version: 2, description: "Ships orders" }));
  await screen.rerender(vault());
  await expect.element(field(/What it is for/)).toHaveValue("Ships orders");
  await shows(page.getByRole("alert"), said);
});

it("takes back a question whose key changed", async () => {
  await using screen = await open(keys(SHOP));
  await userEvent.click(button(/SHOP_API_KEY/));
  await userEvent.click(button("Delete key"));
  await expect.element(page.getByRole("alertdialog")).toBeInTheDocument();
  set(keys({ ...SHOP, version: 2, access: { type: "all" } }));
  await screen.rerender(vault());
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  await shows(dialog(), "This key changed in the meantime. Check it before you delete it.");
});

it("tells an empty list from one that cannot be read", async () => {
  await using screen = await open(keys());
  await reads(screen, "No keys yet");
  const retry = vi.fn();
  set({ kind: "failed", retry });
  await screen.rerender(vault());
  await reads(screen, "This server cannot read its keys right now.");
  expect(screen.container.textContent).not.toContain("No keys yet");
  await expect.element(button("Add key")).not.toBeInTheDocument();
  await userEvent.click(button("Try again"));
  expect(retry).toHaveBeenCalledOnce();
});

it("keeps the list in place while the keys load", async () => {
  await using screen = await open({ kind: "loading" });
  const list = () => screen.container.querySelector('[data-slot="settings-group"]')!;
  await expect.element(page.getByRole("status", { name: "Loading keys" })).toBeInTheDocument();
  await expect.element(button("Add key")).toBeDisabled();
  const before = list().getBoundingClientRect();
  set(keys(PHOTOS, SHOP, WRITER));
  await screen.rerender(vault());
  await expect.element(button("Add key")).toBeEnabled();
  const after = list().getBoundingClientRect();
  expect([after.top, after.height]).toEqual([before.top, before.height]);
});

it("says a key waits for its value, and why a machine shows none", async () => {
  const away: Machine = { environmentId: VPS, label: "VPS", phase: "offline", keeps: true };
  const old: Machine = {
    environmentId: "old" as EnvironmentId,
    label: "Old server",
    phase: "connected",
    keeps: false,
  };
  await using screen = await open(keys({ ...SHOP, value: "missing" }), {
    machines: [HERE, away, old, { ...old, label: "Turned off", enabled: false }],
  });
  await reads(screen, "No bot gets this key until you enter its value again.");
  await reads(screen, "Not connected. Its keys show when it is back.");
  await reads(screen, "This server needs an update to keep keys.");
  for (const label of ["This Mac", "VPS", "Old server"]) {
    await expect.element(screen.getByRole("heading", { name: label })).toBeInTheDocument();
  }
  expect(screen.container.textContent).not.toContain("Turned off");
  await userEvent.click(button(/SHOP_API_KEY/));
  await expect.element(field("Value")).toHaveAttribute("placeholder", "");
});

it("says which machine a new key goes to when there are several", async () => {
  const vps: Machine = { environmentId: VPS, label: "VPS", phase: "connected", keeps: true };
  await using screen = await open(keys(SHOP), { machines: [HERE, vps] });
  await userEvent.click(button("Add key").nth(1));
  await shows(dialog(), "On VPS");
  await userEvent.click(button("Cancel"));
  await expect.element(dialog()).not.toBeInTheDocument();
  set(keys(SHOP));
  await screen.rerender(vault());
  await userEvent.click(button("Add key"));
  await expect.element(dialog()).toBeInTheDocument();
  expect(dialog().element().textContent).not.toContain("On This Mac");
});

it("tells a device without the right apart from a list that cannot be read", async () => {
  const text = "This device is not allowed to see the keys of your bots.";
  await using screen = await open(keys(SHOP), { denied: true });
  await reads(screen, text);
  expect(screen.container.querySelectorAll("button")).toHaveLength(0);
  await screen.rerender(botPage(FELIX));
  await reads(screen, text);
  expect(screen.container.querySelectorAll("button")).toHaveLength(0);
});

it("only shows the keys to someone who cannot change them", async () => {
  await using screen = await open(keys(SHOP), { mayManage: false });
  await reads(screen, "SHOP_API_KEY");
  expect(screen.container.querySelectorAll("button")).toHaveLength(0);
});

it("shows a bot its keys, and adds one for it alone", async () => {
  set(keys(PHOTOS, SHOP, SPARE, { ...WRITER, overriddenFor: [FELIX.id] }));
  await using screen = await render(botPage(FELIX));
  const rows = screen.container.querySelectorAll('[data-slot="settings-group"] > button');
  expect([...rows].map((row) => row.textContent)).toEqual([
    "SHOP_API_KEYReads ordersOnly Félix",
    "PHOTO_KEY+1",
    "WRITER_API_KEYFélix uses the one set on its provider instead.All bots",
  ]);
  await userEvent.click(button("Add key"));
  await shows(dialog(), "Add a key for Félix");
  await shows(dialog(), "Yunoo gives the key to Félix, who can read it.");
  await userEvent.fill(field("Name"), "SHIPPING_KEY");
  await userEvent.fill(field("Value"), "made-up-0006");
  await userEvent.click(dialog().getByRole("button", { name: "Add key" }));
  expect(inputs()).toMatchObject([{ action: "create", access: some(FELIX) }]);
  await answer(saved({ added: [FELIX.id] }));

  set(keys(SHOP));
  await screen.rerender(botPage(NOUR));
  await reads(screen, "No keys for Nour.");
  expect(screen.container.textContent).not.toContain("Yunoo gives these keys");
});
