import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import { StackActions, useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import type { ThreadGroup, ThreadId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";

import { useOpenBotChat } from "../../features/bots/bot-home";
import { ThreadGestureRow } from "../../features/bots/ThreadGestureRow";
import {
  ThreadRowActionsContext,
  type ThreadRowSelection,
  ThreadRowSelectionContext,
  useWithoutBotRows,
} from "../../features/bots/useWithoutBotRows";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import type { WorkspaceDetail } from "../../features/layout/workspace/workspace-detail-selection";
import { CustomSnoozeSheet } from "../../features/threads/CustomSnoozeSheet";
import { useThreadGroupActions } from "../../features/threads/useThreadGroupActions";
import { useNowMinuteMs } from "../../lib/clock";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { useSentTaskTitle } from "../../state/use-sent-task-title";
import { NdIconButton } from "../NdHeader";
import { NdRow } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { useWriteToBot } from "../new-message/useWriteToBot";
import { BotThreadsList } from "./BotThreadsList";
import { ThreadActionRows } from "./ThreadActionRows";

type SheetView =
  | { readonly type: "list" }
  | {
      readonly type: "thread";
      readonly thread: EnvironmentThreadShell;
      readonly submenu: MenuAction | null;
    }
  | { readonly type: "group"; readonly group: ThreadGroup };

const LIST: SheetView = { type: "list" };

/** The sheet selects no thread, but the row whose menu it draws asks. */
const NO_SELECTION: ThreadRowSelection = {
  mode: false,
  selectedKeys: new Set(),
  start: () => {},
  toggle: () => {},
};

/**
 * A bot's threads, from its name above a conversation or from its page. A long press on one shows
 * its actions in the same sheet. Mount it once it is first opened, and keep it: what was chosen
 * runs after it has closed.
 */
export function BotThreadsSheet(props: {
  readonly entry: DirectoryBot;
  /** Null on the bot's page, which a thread then opens over. */
  readonly openThreadId: ThreadId | null;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const now = useNowMinuteMs();
  const selectDetail = useSelectWorkspaceDetail();
  const { entry, openThreadId, open } = props;
  // Back from what opens over the bot's page returns to it.
  const openDetail = (detail: WorkspaceDetail) =>
    openThreadId === null
      ? navigation.dispatch(StackActions.push(detail.name, detail.params))
      : selectDetail(detail);
  const openBotChat = useOpenBotChat(openDetail);
  const { environmentId, bot } = entry;
  const writeToBot = useWriteToBot(entry, openThreadId === null);
  const groupActions = useThreadGroupActions(environmentId);
  const permissions = useAtomValue(threadRowPermissionsAtom).get(environmentId);
  // A connection that only reads has no action to offer.
  const canAct =
    !entry.offline && (permissions?.canOperateThread === true || permissions?.triageOnly === true);
  const [view, setView] = useState<SheetView>(LIST);
  const [snoozing, setSnoozing] = useState<EnvironmentThreadShell | null>(null);
  // The rows follow every change of every thread, so they are only there while the sheet is.
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);

  const openMain = () =>
    openBotChat({ environmentId: String(environmentId), botId: String(bot.id) });
  const { actions } = useWithoutBotRows({
    onOpenThread: (params) => openDetail({ name: "Thread", params }),
    onScroll: () => {},
  });
  const isOpen = (thread: EnvironmentThreadShell) => thread.id === openThreadId;
  // The conversation behind the sheet goes away with its thread: the bot's main one follows it.
  const rowActions = {
    ...actions,
    archiveThread: async (thread: EnvironmentThreadShell) => {
      const archived = await actions.archiveThread(thread);
      if (archived && isOpen(thread)) openMain();
      return archived;
    },
    confirmDeleteThread: (thread: EnvironmentThreadShell) => {
      if (isOpen(thread)) actions.confirmDeleteThreads([thread], openMain);
      else actions.confirmDeleteThread(thread);
    },
  };

  // It runs once the sheet is gone: UIKit drops a page or a dialog shown while one leaves.
  const chosen = useRef<(() => void) | null>(null);
  const choose = (action: () => void) => {
    chosen.current = action;
    props.onClose();
  };
  const threadTitle = useSentTaskTitle(
    view.type === "thread" ? view.thread : { environmentId, title: "" },
  );
  const title =
    view.type === "list"
      ? bot.name
      : view.type === "group"
        ? view.group.name
        : (view.submenu?.title ?? threadTitle);
  const back =
    view.type === "list"
      ? undefined
      : () => setView(view.type === "thread" && view.submenu ? { ...view, submenu: null } : LIST);
  return (
    <>
      <NdSheet
        open={open}
        onClose={props.onClose}
        onClosed={() => {
          const action = chosen.current;
          chosen.current = null;
          setView(LIST);
          setShown(false);
          action?.();
        }}
        title={title}
        {...(back ? { onBack: back } : {})}
        {...(view.type === "list" && !entry.offline
          ? {
              trailing: (
                <NdIconButton
                  icon="plus"
                  label={gt`New thread`}
                  onPress={() => choose(writeToBot)}
                />
              ),
            }
          : {})}
      >
        {!shown ? null : view.type === "list" ? (
          <BotThreadsList
            entry={entry}
            openThreadId={openThreadId}
            onOpenMain={() =>
              bot.mainThreadId === openThreadId ? props.onClose() : choose(openMain)
            }
            onOpen={(thread) =>
              isOpen(thread) ? props.onClose() : choose(() => actions.openThread(thread))
            }
            onOpenArchive={() => choose(() => navigation.navigate("SettingsArchive"))}
            {...(canAct
              ? { onThreadMenu: (thread) => setView({ type: "thread", thread, submenu: null }) }
              : {})}
            {...(entry.offline || groupActions === null
              ? {}
              : { onGroupMenu: (group) => setView({ type: "group", group }) })}
          />
        ) : view.type === "group" ? (
          <>
            <NdRow
              icon="pencil"
              title={gt`Rename group`}
              onPress={() => choose(() => groupActions?.renameGroup(view.group))}
            />
            <NdRow
              icon="personalhotspot.slash"
              title={gt`Ungroup threads`}
              onPress={() => choose(() => groupActions?.dissolveGroup(view.group))}
            />
          </>
        ) : (
          <ThreadRowActionsContext value={rowActions}>
            <ThreadRowSelectionContext value={NO_SELECTION}>
              <ThreadGestureRow
                thread={view.thread}
                now={now}
                timeAt={view.thread.updatedAt}
                showEnvironment={false}
                hideNewThreadOnBranch
                groupActions={groupActions}
                renderMenu={(menu) => (
                  <ThreadActionRows
                    menu={menu}
                    submenu={view.submenu}
                    onSubmenu={(submenu) => setView({ ...view, submenu })}
                    onChoose={(id, run) =>
                      choose(id === "snooze:custom" ? () => setSnoozing(view.thread) : run)
                    }
                  />
                )}
              />
            </ThreadRowSelectionContext>
          </ThreadRowActionsContext>
        )}
      </NdSheet>
      {snoozing === null ? null : (
        <CustomSnoozeSheet
          onClose={() => setSnoozing(null)}
          onSnooze={(until) => void actions.snoozeThread(snoozing, until)}
        />
      )}
    </>
  );
}
