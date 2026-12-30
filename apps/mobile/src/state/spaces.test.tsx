import { RegistryContext } from "@effect/atom-react";
import type { SpaceView } from "@yunoo/client-runtime/state/open-space";
import { EnvironmentId, SpaceId } from "@yunoo/contracts";
import { AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const asked = vi.hoisted(() => vi.fn<(environmentId: string) => void>());

vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("./use-atom-command", () => ({ useAtomCommand: () => async () => undefined }));
vi.mock("./threads", () => ({ environmentThreadShells: {} }));
vi.mock("./space-image-copy", () => ({ readSpaceImage: async () => null }));
vi.mock("./inbox", () => ({ useInbox: () => ({ pending: [] }) }));
vi.mock("./presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  const studio = {
    entry: { enabled: true, target: { label: "Studio" } },
    connection: { phase: "connected" },
  };
  return {
    environmentPresentations: { presentationsAtom: Atom.make(new Map([["studio", studio]])) },
  };
});
vi.mock("./preferences", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const openSpace = { environmentId: "studio", spaceId: "shop" };
  return {
    mobilePreferencesAtom: Atom.make(AsyncResult.success({ openSpace, newDesign: true })),
    saveMobilePreferences: Atom.fn(() => undefined as never),
  };
});
vi.mock("@yunoo/client-runtime/state/spaces", async (importActual) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const at = "2026-01-01T00:00:00.000Z";
  const space = (id: string, isDefault: boolean) => ({
    id,
    name: id,
    color: "#c8643c",
    icon: null,
    isDefault,
    createdAt: at,
    updatedAt: at,
  });
  const list = Atom.make(
    AsyncResult.success({ spaces: [space("pottery", true), space("shop", false)], bots: [] }),
  );
  return {
    ...(await importActual<typeof import("@yunoo/client-runtime/state/spaces")>()),
    createSpaceEnvironmentAtoms: () => ({
      list: ({ environmentId }: { environmentId: string }) => {
        asked(environmentId);
        return list;
      },
      update: { permissionAtom: () => Atom.make(true) },
    }),
  };
});

import { NewFrameContext } from "../new-design/frame/new-frame-context";
import {
  useEditableSpaceMachines,
  useIsSpaceAway,
  useKeepSpaces,
  useRepairSpaces,
  useSpaceView,
} from "./spaces";

function read(newFrame: boolean) {
  const seen: { view: SpaceView | null; editable: ReadonlyArray<EnvironmentId> } = {
    view: null,
    editable: [],
  };
  function Probe() {
    useKeepSpaces();
    useRepairSpaces();
    useIsSpaceAway();
    seen.view = useSpaceView();
    seen.editable = useEditableSpaceMachines();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const registry = AtomRegistry.make();
  act(() =>
    root.render(
      <RegistryContext value={registry}>
        <NewFrameContext value={newFrame}>
          <Probe />
        </NewFrameContext>
      </RegistryContext>,
    ),
  );
  act(() => root.unmount());
  registry.dispose();
  return seen;
}

beforeEach(() => {
  asked.mockClear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => vi.unstubAllGlobals());

it("opens the chosen space in the new navigation", () => {
  const { view, editable } = read(true);
  expect(view?.open?.id).toBe(SpaceId.make("shop"));
  expect(editable).toEqual([EnvironmentId.make("studio")]);
});

it("asks for no space and hides nothing where the current navigation stays", () => {
  const { view, editable } = read(false);
  expect(view).toMatchObject({ open: null, spaces: [] });
  expect(editable).toEqual([]);
  expect(asked).not.toHaveBeenCalled();
});
