import { presentThreadShell, type EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { EnvironmentId, type ThreadGroup, ThreadId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type { TextInputDialogRequest } from "../../components/ui/Dialog.types";
import { makeRawThreadShell } from "../../test-fixtures";

interface GroupCommand {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly threadId: ThreadId;
    readonly group: ThreadGroup | null;
    readonly expectedGroup: ThreadGroup | null;
  };
}

const mocks = vi.hoisted(() => ({
  shells: { current: [] as ReadonlyArray<unknown> },
  enabled: { current: true },
  canOperate: { current: true },
  setGroup: vi.fn<(command: GroupCommand) => Promise<AsyncResult.AsyncResult<void, Error>>>(),
  alert: vi.fn(),
  prompt: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock("expo-haptics", () => ({
  impactAsync: () => Promise.resolve(),
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: mocks.alert,
  prompt: mocks.prompt,
  confirm: mocks.confirm,
}));
vi.mock("../../i18n/messages", () => ({ m: (message: string) => message }));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "new-id" }));
vi.mock("../../state/query", () => ({ ENVIRONMENT_REQUEST_INTERRUPTED: "interrupted" }));
vi.mock("../../state/server", () => ({
  serverEnvironment: { threadGroupsEnabledAtom: () => Atom.make(() => mocks.enabled.current) },
}));
vi.mock("../../state/thread-row-permissions-atom", () => ({
  threadRowPermissionsAtom: Atom.make(
    () => new Map([["atelier", { canOperateThread: mocks.canOperate.current }]]),
  ),
}));
vi.mock("../../state/threads", () => {
  const shells = Atom.make(() => mocks.shells.current);
  return {
    environmentThreadShells: { threadShellsAtom: shells, visibleThreadShellsAtom: shells },
    threadEnvironment: { setGroup: "set-group" },
  };
});
vi.mock("../../state/atom-registry", async () => {
  const { AtomRegistry } = await import("effect/reactivity");
  return { appAtomRegistry: AtomRegistry.make() };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.setGroup }));

import { RegistryContext } from "@effect/atom-react";
import { appAtomRegistry } from "../../state/atom-registry";
import { type ThreadGroupActions, useThreadGroupActions } from "./useThreadGroupActions";

const atelier = EnvironmentId.make("atelier");
const pay = { id: "pay", name: "Payment" };
const site = { id: "site", name: "Site" };
const thread = (id: string, group: ThreadGroup | null, environmentId = atelier) => ({
  ...presentThreadShell(environmentId, makeRawThreadShell({ id: ThreadId.make(id) })),
  group,
});
const sent = () =>
  mocks.setGroup.mock.calls.map(([command]) => [
    command.environmentId,
    command.input.threadId,
    command.input.group,
    command.input.expectedGroup,
  ]);
const offline = () =>
  Promise.resolve(
    AsyncResult.failure<void, Error>(Cause.fail(new Error("Workshop is not connected."))),
  );

let root: Root;
let actions: ThreadGroupActions | null;
function Probe() {
  actions = useThreadGroupActions(atelier);
  return null;
}
async function open(shells: ReadonlyArray<EnvironmentThreadShell>) {
  mocks.shells.current = shells;
  root = createRoot(document.createElement("div"));
  await act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <Probe />
      </RegistryContext.Provider>,
    ),
  );
}
const lastPrompt = () => mocks.prompt.mock.lastCall![0] as TextInputDialogRequest;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enabled.current = true;
  mocks.canOperate.current = true;
  mocks.setGroup.mockImplementation(() => Promise.resolve(AsyncResult.success(undefined)));
});
afterEach(async () => {
  await act(() => root.unmount());
  appAtomRegistry.reset();
});

it("offers nothing while the machine keeps groups off or lets the phone only read", async () => {
  mocks.enabled.current = false;
  await open([thread("a", pay)]);
  expect(actions).toBeNull();
  await act(() => root.unmount());
  appAtomRegistry.reset();
  mocks.enabled.current = true;
  mocks.canOperate.current = false;
  await open([thread("a", pay)]);
  expect(actions).toBeNull();
});

it("moves a thread to a group and out of it, from the group the user saw", async () => {
  const shells = [thread("a", pay), thread("b", site)];
  await open(shells);
  await act(async () => actions!.changeThread(shells[0]!, { type: "join", groupId: "site" }));
  await act(async () => actions!.changeThread(shells[0]!, { type: "leave" }));
  expect(sent()).toEqual([
    [atelier, "a", site, pay],
    [atelier, "a", null, pay],
  ]);
  expect(mocks.alert).not.toHaveBeenCalled();
});

it("creates a group, or joins the one that already has the typed name", async () => {
  const shells = [thread("a", null), thread("b", site)];
  await open(shells);
  await act(async () => actions!.changeThread(shells[0]!, { type: "new" }));
  await act(async () => lastPrompt().onConfirm("  Stock "));
  await act(async () => lastPrompt().onConfirm("site"));
  await act(async () => lastPrompt().onConfirm("  "));
  expect(sent()).toEqual([
    [atelier, "a", { id: "new-id", name: "Stock" }, null],
    [atelier, "a", site, null],
  ]);
  expect(mocks.alert).toHaveBeenCalledTimes(1);
});

it("renames and ungroups every thread of the group, on each machine", async () => {
  const bureau = EnvironmentId.make("bureau");
  await open([thread("a", pay), thread("b", pay, bureau), thread("c", site)]);
  await act(async () => actions!.renameGroup(pay));
  expect(lastPrompt().initialValue).toBe("Payment");
  await act(async () => lastPrompt().onConfirm("Payment"));
  expect(sent()).toEqual([]);
  await act(async () => lastPrompt().onConfirm("Checkout"));
  const checkout = { id: "pay", name: "Checkout" };
  expect(sent()).toEqual([
    [atelier, "a", checkout, pay],
    [bureau, "b", checkout, pay],
  ]);
  mocks.setGroup.mockClear();
  await act(async () => actions!.dissolveGroup(pay));
  expect(sent()).toEqual([]);
  await act(async () => mocks.confirm.mock.lastCall![0].onConfirm());
  expect(sent()).toEqual([
    [atelier, "a", null, pay],
    [bureau, "b", null, pay],
  ]);
});

it("says once that a change did not go through, and sends it once", async () => {
  const shells = [thread("a", pay), thread("b", pay)];
  await open(shells);
  mocks.setGroup.mockImplementation(offline);
  await act(async () => actions!.changeThread(shells[0]!, { type: "leave" }));
  expect(mocks.setGroup).toHaveBeenCalledTimes(1);
  expect(mocks.alert.mock.calls).toEqual([
    ["Could not change the thread's group", "Workshop is not connected."],
  ]);
  mocks.alert.mockClear();
  await act(async () => actions!.dissolveGroup(pay));
  await act(async () => mocks.confirm.mock.lastCall![0].onConfirm());
  expect(mocks.alert.mock.calls.map(([title]) => title)).toEqual(["Could not ungroup the threads"]);
});

it("says so when only some threads of a group changed", async () => {
  await open([thread("a", pay), thread("b", pay)]);
  mocks.setGroup.mockImplementationOnce(offline);
  await act(async () => actions!.dissolveGroup(pay));
  await act(async () => mocks.confirm.mock.lastCall![0].onConfirm());
  expect(mocks.alert.mock.calls.map(([title]) => title)).toEqual([
    "Some threads could not be updated",
  ]);
});
