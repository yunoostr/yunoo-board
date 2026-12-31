import { BotId, EnvironmentId, ProjectId, ThreadId } from "@yunoo/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import type { DirectoryBot } from "../../state/bot-directory.logic";
import type { ComposerDraftProject } from "../../state/composer-draft-place";
import { BotActionsSheet } from "../discussions/BotActionsSheet";
import { BotThreadsSheet } from "../threads/BotThreadsSheet";

interface SheetProps {
  readonly onClose: () => void;
  readonly onClosed: () => void;
  readonly trailing?: ReactNode;
  readonly children?: ReactNode;
}
interface ButtonProps {
  readonly title?: string;
  readonly label?: string;
  readonly onPress: () => void;
}

const app = vi.hoisted(() => ({
  dispatch: vi.fn(),
  selectDetail: vi.fn(),
  alert: vi.fn(),
  give: vi.fn(),
  projects: [] as ReadonlyArray<object>,
  drafts: {} as Record<string, { text: string; project?: object }>,
}));
const Button = vi.hoisted(() => (props: ButtonProps) => (
  <button onClick={props.onPress}>{props.title ?? props.label}</button>
));

vi.mock("@react-navigation/native", () => ({
  StackActions: { push: (name: string, params: object) => ({ push: name, params }) },
  useNavigation: () => ({ dispatch: app.dispatch }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => new Map() }));
vi.mock("../../components/ui/Dialog", () => ({ alert: app.alert }));
vi.mock("../../features/bots/bot-home", () => ({ useOpenBotChat: () => vi.fn() }));
vi.mock("../../features/bots/ThreadGestureRow", () => ({ ThreadGestureRow: () => null }));
vi.mock("../../features/bots/useNewChatSelection", () => ({
  useNewChatProject: () => ({ project: app.projects[0] ?? null, projects: app.projects }),
}));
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
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "request" }));
vi.mock("../../state/thread-row-permissions-atom", () => ({ threadRowPermissionsAtom: {} }));
vi.mock("../../state/use-sent-task-title", () => ({ useSentTaskTitle: () => "" }));
vi.mock("../../state/use-composer-drafts", () => ({
  openNewMessageDraft: async (project: object) => {
    app.drafts["new-message"] ??= { text: "", project };
    return "new-message";
  },
  createNewTaskDraft: (project: object) => {
    app.drafts["another"] = { text: "", project };
    return "another";
  },
  getComposerDraftSnapshot: (key: string) => app.drafts[key],
  giveNewTaskDraftToBot: app.give,
}));
vi.mock("../discussions/useBotGroupMoves", () => ({ useBotGroupMoves: () => null }));
vi.mock("../spaces/SpaceRows", () => ({ BotSpaceRows: () => null, ChangeSpaceRow: () => null }));
vi.mock("../spaces/useSpaceActions", () => ({ useBotSpaceMoves: () => null }));
vi.mock("../threads/BotThreadsList", () => ({ BotThreadsList: () => null }));
vi.mock("../threads/ThreadActionRows", () => ({ ThreadActionRows: () => null }));
vi.mock("../NdHeader", () => ({ NdIconButton: Button }));
vi.mock("../NdIcon", () => ({ NdIcon: () => null }));
vi.mock("../NdRow", () => ({ NdRow: Button }));
vi.mock("../NdSheet", () => ({
  NdSheet: (props: SheetProps) => (
    <section>
      {props.trailing}
      {props.children}
      <button onClick={props.onClosed}>gone</button>
    </section>
  ),
}));

const studio = EnvironmentId.make("studio");
const site = { environmentId: studio, id: ProjectId.make("site"), workspaceRoot: "/site" };
const shop = { environmentId: studio, id: ProjectId.make("shop"), workspaceRoot: "/shop" };
const felix = BotId.make("felix");
const felixProjects: DirectoryBot["bot"]["projects"] = [shop.id];
const entry = {
  environmentId: studio,
  environmentLabel: "Studio",
  bot: { id: felix, name: "Félix", projects: felixProjects },
  offline: false,
} as DirectoryBot;
const onClose = () => {};

const inConversation = (
  <BotThreadsSheet entry={entry} openThreadId={ThreadId.make("glaze")} open onClose={onClose} />
);
const threadsOnItsPage = (
  <BotThreadsSheet entry={entry} openThreadId={null} open onClose={onClose} />
);
const longPress = <BotActionsSheet entry={entry} open onClose={onClose} />;
const menuOfItsPage = (
  <BotActionsSheet entry={entry} open onClose={onClose} ownPage={{ onEdit: null }} />
);

async function pressNewThread(sheet: ReactNode) {
  const page = document.createElement("div");
  const root = createRoot(page);
  const press = (label: string) =>
    act(async () =>
      [...page.querySelectorAll("button")]
        .find(({ textContent }) => textContent === label)!
        .click(),
    );
  await act(async () => root.render(sheet));
  await press("New thread");
  // Nothing opens under a sheet that is still there.
  expect(app.selectDetail).not.toHaveBeenCalled();
  expect(app.dispatch).not.toHaveBeenCalled();
  await press("gone");
  await act(async () => root.unmount());
}

const newMessage = (draftId: string) => ({ draft: { requestId: "request", draftId } });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  app.projects = [site, shop];
  app.drafts = {};
});

it.each([
  { from: "a conversation", sheet: inConversation, over: false },
  { from: "a long press on the bot", sheet: longPress, over: false },
  { from: "the threads on the bot's page", sheet: threadsOnItsPage, over: true },
  { from: "the menu of the bot's page", sheet: menuOfItsPage, over: true },
])("opens New message for the bot from $from", async ({ sheet, over }) => {
  await pressNewThread(sheet);
  expect(app.give).toHaveBeenCalledExactlyOnceWith(
    "new-message",
    felix,
    { environmentId: studio, projectId: shop.id },
    { keepPullRequestWorkspace: false },
  );
  const params = newMessage("new-message");
  if (over) {
    expect(app.dispatch).toHaveBeenCalledExactlyOnceWith({ push: "Thread", params });
    expect(app.selectDetail).not.toHaveBeenCalled();
  } else {
    expect(app.selectDetail).toHaveBeenCalledExactlyOnceWith({ name: "Thread", params });
    expect(app.dispatch).not.toHaveBeenCalled();
  }
});

it("keeps the project chosen for the bot in a message left there", async () => {
  const project: ComposerDraftProject = {
    environmentId: studio,
    projectId: site.id,
    createdAt: "2026-12-30T10:00:00.000Z",
    botId: felix,
  };
  app.drafts["new-message"] = { text: "order more clay", project };
  await pressNewThread(longPress);
  expect(app.give).not.toHaveBeenCalled();
  expect(app.selectDetail).toHaveBeenCalledExactlyOnceWith({
    name: "Thread",
    params: newMessage("new-message"),
  });
});

it("says so when the bot has no project to work in", async () => {
  app.projects = [];
  await pressNewThread(longPress);
  expect(app.alert).toHaveBeenCalledOnce();
  expect(app.selectDetail).not.toHaveBeenCalled();
});
