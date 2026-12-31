import { BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import type { DirectoryBot } from "../../state/bot-directory.logic";
import { BotThreadsSheet } from "./BotThreadsSheet";

const app = vi.hoisted(() => ({ dispatch: vi.fn(), selectDetail: vi.fn() }));

vi.mock("@react-navigation/native", () => ({
  StackActions: { push: (name: string, params: object) => ({ push: name, params }) },
  useNavigation: () => ({ dispatch: app.dispatch }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => new Map() }));
vi.mock("../../features/bots/ThreadGestureRow", () => ({ ThreadGestureRow: () => null }));
vi.mock("../../features/bots/useWithoutBotRows", () => ({
  useWithoutBotRows: () => ({ actions: {} }),
}));
vi.mock("../../features/layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => app.selectDetail,
}));
vi.mock("../../features/threads/CustomSnoozeSheet", () => ({ CustomSnoozeSheet: () => null }));
vi.mock("../../features/threads/useThreadGroupActions", () => ({
  useThreadGroupActions: () => null,
}));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/bot-directory", () => ({ botEnvironmentsAtom: {}, useBot: () => null }));
vi.mock("../../state/bots", () => ({ botEnvironment: {} }));
vi.mock("../../state/inbox", () => ({ useInbox: () => ({ pending: [] }) }));
vi.mock("../../state/thread-row-permissions-atom", () => ({ threadRowPermissionsAtom: {} }));
vi.mock("../../state/threads", () => ({ environmentThreadShells: {} }));
vi.mock("../../state/use-sent-task-title", () => ({
  useSentTaskTitle: ({ title }: { readonly title: string }) => title,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async () => ({ _tag: "Success", value: { threadId: "main" } }),
}));
vi.mock("../new-message/useWriteToBot", () => ({ useWriteToBot: () => vi.fn() }));
vi.mock("../NdHeader", () => ({ NdIconButton: () => null }));
vi.mock("../NdRow", () => ({ NdRow: () => null }));
vi.mock("../NdSheet", () => ({
  NdSheet: (props: { readonly onClosed: () => void; readonly children?: ReactNode }) => (
    <section>
      {props.children}
      <button onClick={props.onClosed}>gone</button>
    </section>
  ),
}));
vi.mock("./BotThreadsList", () => ({
  BotThreadsList: (props: { readonly onOpenMain: () => void }) => (
    <button onClick={props.onOpenMain}>Main conversation</button>
  ),
}));
vi.mock("./ThreadActionRows", () => ({ ThreadActionRows: () => null }));

const entry = {
  environmentId: EnvironmentId.make("studio"),
  bot: { id: BotId.make("felix"), name: "Félix" },
  offline: false,
} as DirectoryBot;
const params = { environmentId: "studio", threadId: "main" };

async function openMain(openThreadId: ThreadId | null) {
  const page = document.createElement("div");
  const root = createRoot(page);
  await act(async () =>
    root.render(
      <BotThreadsSheet entry={entry} openThreadId={openThreadId} open onClose={() => {}} />,
    ),
  );
  for (const button of page.querySelectorAll("button")) await act(async () => button.click());
  await act(async () => root.unmount());
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
});

it("opens the main conversation over the bot's page, so Back returns there", async () => {
  await openMain(null);
  expect(app.dispatch).toHaveBeenCalledExactlyOnceWith({ push: "Thread", params });
  expect(app.selectDetail).not.toHaveBeenCalled();
});

it("opens the main conversation in place of another conversation", async () => {
  await openMain(ThreadId.make("glaze"));
  expect(app.selectDetail).toHaveBeenCalledExactlyOnceWith({ name: "Thread", params });
  expect(app.dispatch).not.toHaveBeenCalled();
});
