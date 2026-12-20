import { EnvironmentId } from "@yunoo/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const calls = vi.hoisted(() => ({ order: [] as Array<string> }));

vi.mock("../../connection/catalog", () => ({
  environmentCatalog: {
    remove: () => calls.order.push("remove"),
    setEnabled: () => calls.order.push("setEnabled"),
    setPinned: () => calls.order.push("setPinned"),
  },
}));
vi.mock("../../connection/onboarding", () => ({
  connectPairingUrl: () => calls.order.push("connect"),
  updateBearerConnection: () => calls.order.push("updateBearer"),
}));
vi.mock("../../state/workspace", () => ({ useWorkspaceEnvironments: () => [] }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: () => unknown) => async () => command(),
}));
vi.mock("../push/pushRegistrationRuntime", () => ({
  unregisterPush: async () => {
    calls.order.push("unregisterPush");
  },
}));

import { useConnectionController } from "./useConnectionController";

const environmentId = EnvironmentId.make("workshop");

function controller() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let current: ReturnType<typeof useConnectionController> | null = null;
  function Probe() {
    current = useConnectionController();
    return null;
  }
  act(() => createRoot(document.createElement("div")).render(<Probe />));
  if (current === null) throw new Error("The controller did not render.");
  return current as ReturnType<typeof useConnectionController>;
}

it("asks the environment to forget the phone before switching it off", async () => {
  calls.order.length = 0;
  await controller().setEnvironmentEnabled(environmentId, false);
  expect(calls.order).toEqual(["unregisterPush", "setEnabled"]);
});

it("leaves the registration alone when an environment is switched on", async () => {
  calls.order.length = 0;
  await controller().setEnvironmentEnabled(environmentId, true);
  expect(calls.order).toEqual(["setEnabled"]);
});

it("asks the environment to forget the phone before removing it", async () => {
  calls.order.length = 0;
  await controller().removeEnvironment(environmentId);
  expect(calls.order).toEqual(["unregisterPush", "remove"]);
});
