import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { NewMessageFaces } from "./NewMessageFaces";

const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => props.children);
const state = vi.hoisted(() => ({ environmentId: null as string | null, navigate: vi.fn() }));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT };
});
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: Box,
  Pressable: (props: {
    readonly accessibilityLabel: string;
    readonly onPress: () => void;
    readonly children: ReactNode;
  }) => (
    <button type="button" aria-label={props.accessibilityLabel} onClick={() => props.onPress()}>
      {props.children}
    </button>
  ),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: state.navigate }),
}));
vi.mock("expo-haptics", () => ({}));
vi.mock("../../components/BotFace", () => ({ BotFace: () => null }));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Box }));
vi.mock("../../features/threads/new-task-flow-provider", () => ({
  useNewTaskFlow: () => ({ isScratchDraft: false, prompt: "", projectWithoutBot: null }),
}));
vi.mock("../../state/bot-directory.logic", () => ({ directoryBots: () => [] }));
vi.mock("../../state/entities", () => ({ useProjects: () => [] }));
vi.mock("../discussions/discussions-space", () => ({
  useDiscussionsSpace: () => ({ directory: {}, environmentId: state.environmentId }),
}));
vi.mock("../NdIcon", () => ({ NdIcon: () => null }));
vi.mock("../NdText", () => ({ NdText: Box }));
vi.mock("../useLargeText", () => ({ useLargeText: () => false }));
vi.mock("./new-message.logic", () => ({ messageBots: () => [] }));
vi.mock("./useMessageBot", () => ({ useMessageBot: () => null }));

it.each([
  { environmentId: null, params: {} },
  { environmentId: "workshop", params: { environmentId: "workshop" } },
])("opens the new bot page from its tile, on $environmentId", async ({ environmentId, params }) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.environmentId = environmentId;
  state.navigate.mockClear();
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<NewMessageFaces locked={false} />));
  await act(async () => container.querySelector<HTMLElement>('[aria-label="New bot"]')!.click());
  expect(state.navigate).toHaveBeenCalledExactlyOnceWith("NewBotPage", params);
  await act(async () => root.unmount());
});
