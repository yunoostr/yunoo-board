import {
  BotId,
  type BotSecret,
  BotSecretChangedError,
  type BotSecretCreateInput,
  type BotSecretUpdateError,
  BotSecretId,
  BotSecretNameTakenError,
  type BotSecretUpdateInput,
  EnvironmentId,
} from "@yunoo/contracts";
import { Cause } from "effect";
import * as Redacted from "effect/Redacted";
import { AsyncResult } from "effect/reactivity";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type * as Dialog from "../../components/ui/Dialog";

type Sent = Partial<BotSecretCreateInput & BotSecretUpdateInput>;
const state = vi.hoisted(() => ({
  sent: [] as Array<{ readonly command: string; readonly input: object }>,
  answers: [] as object[],
  asked: [] as Array<{ readonly title: string; readonly message: string | undefined }>,
  alerts: [] as string[],
  agrees: true,
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mFallback };
});
vi.mock("../../components/ui/Dialog", () => ({
  alert: (title: string) => void state.alerts.push(title),
  confirm: (request: Dialog.ConfirmDialogRequest) => {
    state.asked.push({ title: request.title, message: request.message });
    if (state.agrees) request.onConfirm();
    else request.onCancel?.();
  },
}));
vi.mock("../../features/automations/automationText", () => ({
  useConjunction: () => (names: ReadonlyArray<string>) => names.join(" and "),
}));
vi.mock("../../state/botSecrets", () => ({
  botSecretsEnvironment: { create: "create", update: "update", remove: "remove" },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => async (request: { readonly input: object }) => {
    state.sent.push({ command, input: request.input });
    return state.answers.shift();
  },
}));

import { useKeyForm } from "./useKeyForm";

const at = "2027-01-01T08:00:00.000Z";
const felix = BotId.make("felix");
const nour = BotId.make("nour");
const bots = [
  { id: felix, name: "Félix", createdAt: at },
  { id: nour, name: "Nour", createdAt: at },
];
const key: BotSecret = {
  id: BotSecretId.make("shop"),
  name: "SHOP_KEY",
  description: "Orders",
  access: { type: "some", bots: [felix, nour].map((id) => ({ id, since: at })) },
  version: 1,
  createdAt: at,
  valueChangedAt: at,
  value: "kept",
  overriddenFor: [],
};

const none = { added: [], replaced: [], removed: [] };

let root: Root;
let form: ReturnType<typeof useKeyForm>;
const said = vi.fn<(message: string) => void>();
const focused = vi.fn<(field: string) => void>();
const keep = (shown: typeof form) => {
  form = shown;
};
function Form(props: {
  readonly opened: BotSecret | null;
  readonly live: BotSecret | null;
  readonly onForm: typeof keep;
}) {
  const { onForm, ...key } = props;
  const environmentId = EnvironmentId.make("atelier");
  onForm(useKeyForm({ ...key, environmentId, bots, onProblem: focused }));
  return null;
}
const show = (opened: BotSecret | null, live = opened) =>
  act(async () => root.render(<Form opened={opened} live={live} onForm={keep} />));
const does = (change: () => void | Promise<void>) => act(async () => change());
const refused = (error: BotSecretUpdateError) => AsyncResult.failure(Cause.fail(error));
const inputs = () => state.sent.map(({ input }) => input as Sent);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(state, { sent: [], answers: [], asked: [], alerts: [], agrees: true });
  said.mockClear();
  focused.mockClear();
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("fills the name and the value from a pasted line, and adds the key", async () => {
  await show(null);
  await does(() => form.typeName("shop_key=made-up-value"));
  expect([form.name, form.value]).toEqual(["SHOP_KEY", "made-up-value"]);
  state.answers = [AsyncResult.success({ effects: none })];
  await does(() => form.submit(said));
  const [sent] = inputs();
  expect(sent).toMatchObject({ name: "SHOP_KEY", description: "", access: { type: "none" } });
  expect(Redacted.value(sent!.value!)).toBe("made-up-value");
  expect(said).toHaveBeenCalledWith("Key added.");
});

it("does not split what is typed one letter at a time", async () => {
  await show(null);
  for (const typed of ["a", "A=", "A=b"]) await does(() => form.typeName(typed));
  expect([form.name, form.value]).toEqual(["A=B", ""]);
});

it("never shows a pasted value it cannot tell from the name", async () => {
  await show(null);
  for (const pasted of [
    "A_KEY=made-up-1 B_KEY=made-up-2",
    "SHOP_KEY: made-up",
    "bWFkZS11cA==",
    "-----BEGIN MADE UP----- abc",
  ]) {
    await does(() => form.typeName(pasted));
    expect([form.name, form.value], pasted).toEqual(["", ""]);
    expect(form.problem?.text).toBe("Paste one key at a time, as NAME=value.");
  }
  // Over a longer name, so that the text gets no longer.
  await does(() => form.typeName("A_LONGER_NAME_THAN_THAT"));
  await does(() => form.typeName("SHOP_KEY=made"));
  expect([form.name, form.value]).toEqual(["SHOP_KEY", "made"]);
  // Before the name that was there, which is not part of the value.
  await does(() => form.typeName("OTHER_KEY=made-up-SHOP_KEY"));
  expect([form.name, form.value]).toEqual(["SHOP_KEY", "made"]);
});

it("does not take the end of the name that was there for the end of a pasted value", async () => {
  await show(null);
  for (const [before, after] of [
    // `SHOP=made-up-1234` over "OTHER", then `SHOP_KEY=made-up-1234` over "SHOP".
    ["OTHER_KEY", "SHOP=made-up-1234_KEY"],
    ["SHOP_KEY", "SHOP_KEY=made-up-1234_KEY"],
  ] as const) {
    await does(() => form.edit({ name: before }));
    await does(() => form.typeName(after));
    expect([form.name, form.value], after).toEqual([before, ""]);
    expect(form.problem).toEqual({ field: "name", text: "Clear the name, then paste again." });
  }
  // Once it is cleared, the same variable goes in.
  await does(() => form.typeName(""));
  await does(() => form.typeName("SHOP_KEY=made-up-KEY"));
  expect([form.name, form.value, form.problem]).toEqual(["SHOP_KEY", "made-up-KEY", null]);
});

const SEVERAL_LINES =
  "This key has several lines, and this field lost them. Add it from a computer.";

it("refuses a key file that lost its lines in the field", async () => {
  await show(null);
  await does(() => form.edit({ name: "PEM_KEY" }));
  await does(() => form.typeValue("-----BEGIN MADE UP----- abc= -----END MADE UP-----"));
  await does(() => form.submit(said));
  expect(form.problem).toEqual({ field: "value", text: SEVERAL_LINES });
  expect(focused).toHaveBeenCalledWith("value");
  expect(state.sent).toEqual([]);

  // Its line breaks are written out: nothing is lost.
  await does(() =>
    form.typeValue(String.raw`-----BEGIN MADE UP-----\nabc=\n-----END MADE UP-----`),
  );
  state.answers = [AsyncResult.success({ effects: none })];
  await does(() => form.submit(said));
  expect(state.sent).toHaveLength(1);
});

it("refuses a variable of several lines pasted in the name, with its lines or without", async () => {
  await show(null);
  await does(() => form.typeName('PEM_KEY="-----BEGIN MADE UP-----\nabc=\n-----END MADE UP-----"'));
  expect([form.name, form.value]).toEqual(["PEM_KEY", ""]);
  expect(form.problem).toEqual({ field: "value", text: SEVERAL_LINES });

  await does(() => form.typeName(""));
  await does(() => form.typeName('PEM_KEY="-----BEGIN MADE UP----- abc= -----END MADE UP-----"'));
  await does(() => form.submit(said));
  expect(form.problem).toEqual({ field: "value", text: SEVERAL_LINES });
  expect(state.sent).toEqual([]);
});

it("leaves the key it changes alone until the lost access is agreed to", async () => {
  await show(key);
  await does(() => form.edit({ bots: new Map([[nour, false]]) }));
  const confirm = AsyncResult.success({ _tag: "confirm", removing: [nour] });
  state.answers = [confirm];
  state.agrees = false;
  await does(() => form.submit(said));
  expect(state.asked[0]?.title).toBe("Remove access for Nour?");
  expect(state.sent).toHaveLength(1);
  expect(form.busy).toBe(false);

  state.agrees = true;
  state.answers = [confirm, AsyncResult.success({ _tag: "saved", effects: none })];
  await does(() => form.submit(said));
  expect(inputs().map((input) => input.confirmedRemoving)).toEqual([[], [], [nour]]);
  // The value was not typed: nothing is sent for it.
  expect(inputs().every((input) => !("value" in input))).toBe(true);
  expect(said).toHaveBeenCalledOnce();
});

it("names a bot that cannot be read by its id", async () => {
  const broken = BotId.make("broken");
  await show({ ...key, access: { type: "some", bots: [{ id: broken, since: at }] } });
  await does(() => form.edit({ bots: new Map([[broken, false]]) }));
  state.answers = [
    AsyncResult.success({ _tag: "confirm", removing: [broken] }),
    AsyncResult.success({ _tag: "saved", effects: none }),
  ];
  await does(() => form.submit(said));
  expect(state.asked[0]?.title).toBe("Remove access for broken?");
});

it("asks about the old name, not the access, when the key is only renamed", async () => {
  await show(key);
  await does(() => form.typeName("SHOP_KEYS"));
  state.answers = [
    AsyncResult.success({ _tag: "confirm", removing: [felix, nour] }),
    AsyncResult.success({ _tag: "saved", effects: none }),
  ];
  await does(() => form.submit(said));
  expect(state.asked[0]?.title).toBe("Rename SHOP_KEY?");
  expect(inputs()[1]).toMatchObject({ name: "SHOP_KEYS", confirmedRemoving: [felix, nour] });
});

it("keeps what is typed when the key changed elsewhere, then saves over its new version", async () => {
  await show(key);
  await does(() => form.edit({ purpose: "Orders and returns" }));
  const changed: BotSecret = { ...key, name: "STORE_KEY", version: 2 };
  // Seen before the save: the page still shows the key the person is changing.
  await show(key, changed);
  expect(form.name).toBe("SHOP_KEY");
  state.answers = [refused(new BotSecretChangedError())];
  await does(() => form.submit(said));
  expect(inputs()[0]?.version).toBe(1);
  expect(state.alerts).toEqual(["Could not save the key"]);
  expect([form.name, form.purpose]).toEqual(["STORE_KEY", "Orders and returns"]);

  state.answers = [AsyncResult.success({ _tag: "saved", effects: none })];
  await does(() => form.submit(said));
  expect(inputs()[1]).toMatchObject({ version: 2, description: "Orders and returns" });
  expect(inputs()[1]).not.toHaveProperty("name");
  // Who gets the key was not touched: sending it could undo a choice this page does not show.
  expect(inputs()[1]).not.toHaveProperty("access");
});

it("says under the name who already has it, and which key that is", async () => {
  await show(null);
  await does(() => form.typeName("SHOP_KEY=made-up-value"));
  state.answers = [refused(new BotSecretNameTakenError({ secretId: key.id, botId: felix }))];
  await does(() => form.submit(said));
  expect(form.problem).toEqual({
    field: "name",
    text: "Félix already gets a key with this name.",
    takenBy: key.id,
  });
  expect(focused).toHaveBeenCalledWith("name");
  expect(form.value).toBe("made-up-value");
});

it("gives the id of a bot the list does not have, when that one has the name", async () => {
  await show(null);
  await does(() => form.typeName("SHOP_KEY=made-up-value"));
  const error = new BotSecretNameTakenError({ secretId: key.id, botId: BotId.make("broken") });
  state.answers = [refused(error)];
  await does(() => form.submit(said));
  expect(form.problem?.text).toBe("broken already gets a key with this name.");
});

it("asks before it deletes", async () => {
  await show(key);
  state.agrees = false;
  await does(() => form.erase(key, said));
  expect(state.asked[0]?.title).toBe("Delete SHOP_KEY?");
  expect(state.sent).toEqual([]);
  state.agrees = true;
  state.answers = [AsyncResult.success({})];
  await does(() => form.erase(key, said));
  expect(state.sent).toEqual([{ command: "remove", input: { id: key.id, version: 1 } }]);
  expect(said).toHaveBeenCalledWith("Key deleted.");
});
