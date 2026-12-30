import { useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import { isThreadWorking } from "@yunoo/client-runtime/state/thread-inbox";
import { useGT } from "gt-react-native";
import type { ComponentProps } from "react";
import { Pressable } from "react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { useThreadListActions } from "../../features/home/useThreadListActions";
import { ThreadHeader } from "../../features/threads/ThreadHeader";
import { useOpenLinkedThread } from "../../features/threads/useOpenLinkedThread";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useThreadShell } from "../../state/entities";
import { getComposerDraftSnapshot, setComposerDraftText } from "../../state/use-composer-drafts";
import { putCommandFirst } from "../chat/composerInsertion";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdText } from "../NdText";
import { useBotName } from "./useBotName";

type SideThreadHeaderProps = Omit<
  ComponentProps<typeof ThreadHeader>,
  "title" | "subtitle" | "chat" | "extraItems"
> & {
  readonly thread: EnvironmentThreadShell;
  /** What is happening to the connection, or to the thread. It comes before the rest. */
  readonly status: string | null;
};

function useParent(thread: EnvironmentThreadShell) {
  const { parentThreadId } = thread.lineage;
  const shell = useThreadShell(
    parentThreadId === null ? null : scopeThreadRef(thread.environmentId, parentThreadId),
  );
  const botName = useBotName(thread.environmentId, shell?.source.botId);
  return { shell, botName };
}

/** The top of a subagent: what it was asked to do, and by whom. */
export function SubagentHeader({ thread, status, ...header }: SideThreadHeaderProps) {
  const gt = useGT();
  const open = useOpenLinkedThread();
  const { shell, botName } = useParent(thread);
  return (
    <ThreadHeader
      {...header}
      title={thread.title}
      subtitle={
        status ??
        (botName !== null
          ? gt`Asked by ${{ name: botName }}`
          : shell !== null
            ? gt`From “${{ title: shell.title }}”`
            : "")
      }
      extraItems={
        shell === null
          ? []
          : [
              {
                id: "open-parent",
                title: gt`Open parent`,
                icon: "arrow.turn.left.up",
                onPress: () =>
                  open({ environmentId: shell.environmentId, threadId: String(shell.id) }),
              },
            ]
      }
    />
  );
}

/** The top of a question asked beside a conversation, which goes on without it. */
export function SideQuestionHeader({ thread, status, ...header }: SideThreadHeaderProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const open = useOpenLinkedThread();
  const { renameThread, confirmDeleteThreads } = useThreadListActions();
  const { shell, botName } = useParent(thread);
  const openParent = () => {
    if (shell !== null) {
      open({ environmentId: shell.environmentId, threadId: String(shell.id) });
    }
  };
  const extraItems: ReadonlyArray<AppBarMenuItem> = [
    ...(shell === null
      ? []
      : [
          {
            id: "ask-another",
            title: gt`Ask another`,
            icon: "plus",
            onPress: () => {
              const key = scopedThreadKey(shell.environmentId, shell.id);
              const { text } = getComposerDraftSnapshot(key);
              if (!text.trimStart().startsWith("/side")) {
                setComposerDraftText(key, putCommandFirst(text, "/side ").text);
              }
              openParent();
            },
          },
        ]),
    {
      id: "rename",
      title: gt({ context: "verb, menu item" })`Rename`,
      icon: "pencil",
      onPress: () => renameThread(thread),
    },
    {
      id: "delete",
      title: gt({ context: "verb, menu item" })`Delete`,
      icon: "trash",
      destructive: true,
      onPress: () =>
        confirmDeleteThreads([thread], () => {
          if (navigation.isFocused()) navigation.goBack();
        }),
    },
  ];
  return (
    <>
      <ThreadHeader
        {...header}
        title={gt`Side question`}
        subtitle={
          status ??
          (shell !== null && botName !== null && isThreadWorking(shell)
            ? gt`${{ name: botName }} keeps working`
            : (botName ?? ""))
        }
        extraItems={extraItems}
      />
      {shell === null ? null : (
        <Pressable
          accessibilityRole="link"
          onPress={openParent}
          className="flex-row items-center justify-center bg-nd-canvas active:opacity-55"
          style={{ minHeight: ND.touch, gap: 2, paddingHorizontal: ND.gutter }}
        >
          <NdText size="caption" className="min-w-0 shrink text-nd-muted" numberOfLines={1}>
            {gt`From “${{ title: shell.title }}”`}
          </NdText>
          <NdIcon name="chevron.right" size={16} tintColorClassName="accent-nd-muted" />
        </Pressable>
      )}
    </>
  );
}
