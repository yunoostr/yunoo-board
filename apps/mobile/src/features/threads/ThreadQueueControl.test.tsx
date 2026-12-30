import type { AtomCommandResult } from "@yunoo/client-runtime/state/runtime";
import { EnvironmentId, type RuntimeMode, ThreadId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  workflow: null as object | null,
  shown: undefined as string | undefined,
  calls: [] as Array<{ readonly command: string; readonly input: object }>,
  failing: null as string | null,
  alert: null as string | null,
}));
const passThrough = vi.hoisted(
  () => (props: { readonly children?: React.ReactNode }) => props.children,
);

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return {
    ...gt,
    T: passThrough,
    useGT: () => sourceGT,
    useMessages: () => gt.mFallback,
  };
});
vi.mock("react-native", () => import("../automations/testing/nativeStubs"));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ goBack: vi.fn() }) }));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => undefined }));
vi.mock("react-native-gesture-handler", () => ({ GestureHandlerRootView: passThrough }));
vi.mock("react-native-gesture-handler/ReanimatedSwipeable", () => ({ default: passThrough }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../../components/ui/Button", () => import("../automations/testing/nativeStubs"));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (title: string) => {
    state.alert = title;
  },
}));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: passThrough }));
vi.mock("../../components/ui/Menu", () => ({ Menu: passThrough }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: passThrough }));
vi.mock("../../state/assets", () => ({ useAssetUrl: () => null }));
vi.mock("./useThreadWorkspace", () => ({ useMissingWorkspace: () => null }));
vi.mock("../../state/entities", () => ({
  useQuietThreadShell: () => ({ runtimeMode: "full-access" }),
}));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: null }) }));
vi.mock("../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../lib/assetImageSource", () => ({ assetImageSource: () => null }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/queued-run-edit", () => ({ useQueuedRunEdit: () => null }));
vi.mock("../../state/use-composer-drafts", () => ({
  useComposerDraftSettings: () => ({ runtimeMode: state.shown }),
}));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: {
    queueWorkflowAtom: () => Atom.make(() => state.workflow),
    pendingRequestsAtom: () => Atom.make(null),
  },
  threadEnvironment: {
    promoteQueuedRun: "promote",
    cancelQueuedRun: "cancel",
    resumeThreadQueue: "release",
    setRuntimeMode: "save access",
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    (command: string) =>
    async ({ input }: { readonly input: object }): Promise<AtomCommandResult<void, Error>> => {
      state.calls.push({ command, input });
      return command === state.failing
        ? AsyncResult.failure(Cause.fail(new Error("not connected")))
        : AsyncResult.success(undefined);
    },
}));

import { ThreadQueueSheet } from "./ThreadQueueControl";

const target = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
let container: HTMLDivElement;
let root: Root;

const show = (runtimeMode?: RuntimeMode) => {
  state.shown = runtimeMode;
  return act(() => root.render(<ThreadQueueSheet route={{ params: target }} />));
};
const press = (label: string) =>
  act(async () => {
    const button = [...container.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === label,
    );
    if (button === undefined) throw new Error(`No ${label}`);
    button.click();
  });
const sent = () => state.calls.map(({ command }) => command);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  root = createRoot(container);
  state.calls = [];
  state.failing = null;
  state.alert = null;
  state.workflow = {
    isHeld: true,
    canSendNow: true,
    canPromoteToSteer: false,
    activeRun: null,
    queuedRuns: [
      { run: { id: "queued" }, text: "Run the tests", attachments: [], stopBlocksPromotion: false },
    ],
  };
});
afterEach(() => act(() => root.unmount()));

it.each(["Resume queue", "Send now"])("saves the access on screen before %s", async (label) => {
  await show("approval-required");
  await press(label);

  expect(sent()).toEqual(["save access", "release"]);
  expect(state.calls[0]?.input).toMatchObject({ runtimeMode: "approval-required" });
});

it.each(["Resume queue", "Send now"])(
  "only releases on %s with the saved access",
  async (label) => {
    await show();
    await press(label);

    expect(sent()).toEqual(["release"]);
  },
);

it.each([
  { label: "Resume queue", title: "Could not resume queue" },
  { label: "Send now", title: "Could not send queued message" },
])("starts nothing on $label when the access is not saved", async ({ label, title }) => {
  state.failing = "save access";
  await show("approval-required");
  await press(label);

  expect(sent()).toEqual(["save access"]);
  expect(state.alert).toBe(title);
});
