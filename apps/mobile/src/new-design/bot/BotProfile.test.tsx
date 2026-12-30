import { BotId, EnvironmentId } from "@yunoo/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { DirectoryBot } from "../../state/bot-directory.logic";
import { BotProfile } from "./BotProfile";

const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => props.children);
const navigation = vi.hoisted(() => ({ navigate: vi.fn(), dispatch: vi.fn() }));
const query = vi.hoisted(() => () => null);

vi.mock("react-native", () => ({ View: Box }));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  useNavigation: () => navigation,
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => [] }));
vi.mock("../../components/BotFace", () => ({ BotFace: () => null }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Box }));
vi.mock("../../features/bots/bot-home", () => ({ useOpenBotChat: () => vi.fn() }));
vi.mock("../../features/bots/bot-page.logic", () => ({ botPageTasks: () => [1, 2, 3] }));
vi.mock("../../features/bots/BotRows", () => ({ useBotLead: () => null }));
vi.mock("../../features/bots/bots-list.logic", () => ({ botFaceIsStale: () => false }));
vi.mock("../../features/connection/useDisconnectedEnvironments", () => ({
  useDisconnectedEnvironments: () => [],
}));
vi.mock("../../state/bots", () => ({ botEnvironment: { memory: query, details: query } }));
vi.mock("../../state/bot-mail", () => ({ botMailEnvironment: { list: query } }));
vi.mock("../../state/entities", () => ({ useEnvironmentServerConfig: () => null }));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: null }) }));
vi.mock("../../state/shell", () => ({ useEnvironmentShellReadiness: () => ({ synced: true }) }));
vi.mock("../../state/threads", () => ({ environmentThreadShells: {} }));
vi.mock("../discussions/BotActionsSheet", () => ({ BotActionsSheet: () => null }));
vi.mock("../discussions/discussions-space", () => ({
  useDiscussionsSpace: () => ({ environments: [] }),
}));
vi.mock("../discussions/MachineNotices", () => ({ AwayMachinesRow: () => null }));
vi.mock("../NdPill", () => ({ NdPageActions: () => null, NdPill: () => null }));
vi.mock("../NdRow", () => ({
  NdRow: (props: { readonly title: string; readonly onPress: () => void }) => (
    <button onClick={props.onPress}>{props.title}</button>
  ),
}));
vi.mock("../NdText", () => ({ NdText: Box }));
vi.mock("../threads/BotThreadsSheet", () => ({
  BotThreadsSheet: (props: {
    readonly entry: DirectoryBot;
    readonly openThreadId: string | null;
    readonly open: boolean;
    readonly onClose: () => void;
  }) =>
    props.open ? (
      <section onClick={props.onClose}>{`${props.entry.bot.name} ${props.openThreadId}`}</section>
    ) : null,
}));
vi.mock("./useBotAutomationCount", () => ({ useBotAutomationCount: () => null }));

const entry = {
  environmentId: EnvironmentId.make("studio"),
  bot: { id: BotId.make("felix"), name: "Félix", role: "" },
  mood: "idle",
  offline: false,
} as Partial<DirectoryBot> as DirectoryBot;

it("shows the threads of a bot in the sheet of its conversation, over its page", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const page = document.createElement("div");
  const root = createRoot(page);
  act(() => root.render(<BotProfile entry={entry} onEdit={null} onBack={() => {}} />));
  expect(page.querySelector("section")).toBeNull();

  const threads = [...page.querySelectorAll("button")].find((row) => row.textContent === "Threads");
  act(() => threads!.click());
  expect(page.querySelector("section")?.textContent).toBe("Félix null");
  expect(navigation.dispatch).not.toHaveBeenCalled();

  act(() => page.querySelector("section")!.click());
  expect(page.querySelector("section")).toBeNull();
  act(() => root.unmount());
});
