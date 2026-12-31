import { StackActions, type StaticScreenProps, useNavigation } from "@react-navigation/native";
import type { BotTask } from "@yunoo/client-runtime/state/botStatus";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BotFace } from "../../components/BotFace";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useNowMinuteMs } from "../../lib/clock";
import { useBotLookup } from "../../state/bot-directory";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { InboxRow } from "../inbox/InboxRow";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import type { WorkspaceDetail } from "../layout/workspace/workspace-detail-selection";
import { useThreadGroupActions } from "../threads/useThreadGroupActions";
import { useBotHomeContent } from "./bot-home";
import type { BotPageParams } from "./BotPageScreen";
import { TASK_PAGE_SIZE } from "./bot-page.logic";
import { BotTaskGroups } from "./BotTaskGroups";
import { BotTaskReadOnlyRow } from "./BotTaskRow";
import { useBotTaskList } from "./useBotTaskList";

type BotSheetTab = "threads" | "for-you" | "issues";

const FACE_SIZE = 44;

function Empty(props: { readonly text: string }) {
  return <Text className="py-8 text-center text-base text-foreground-muted">{props.text}</Text>;
}

function BotSheetContent(props: { readonly entry: DirectoryBot }) {
  const gt = useGT();
  const now = useNowMinuteMs();
  const selectDetail = useSelectWorkspaceDetail();
  const navigation = useNavigation();
  const { layout } = useAdaptiveWorkspaceLayout();
  // On a phone the sheet gives way to the page, so Back returns to the bot's chat.
  const open = (detail: WorkspaceDetail) => {
    if (layout.usesSplitView) selectDetail(detail);
    else navigation.dispatch(StackActions.replace(detail.name, detail.params));
  };
  const { entry } = props;
  const { environmentId } = entry;
  const name = entry.bot.name;
  const role = entry.bot.role.trim();
  const content = useBotHomeContent(environmentId, entry.bot.id);
  const list = useBotTaskList(entry, content.tasks, TASK_PAGE_SIZE);
  const groupActions = useThreadGroupActions(environmentId);
  const [tab, setTab] = useState<BotSheetTab>("threads");
  const renderTask = (task: BotTask) => (
    <BotTaskReadOnlyRow
      key={task.thread.id}
      task={task}
      now={now}
      groupActions={groupActions}
      onPress={() =>
        open({
          name: "Thread",
          params: {
            environmentId: String(task.thread.environmentId),
            threadId: String(task.thread.id),
          },
        })
      }
    />
  );
  return (
    <>
      <View className="flex-row items-center gap-3 pb-4">
        <BotFace environmentId={environmentId} bot={entry.bot} mood={entry.mood} size={FACE_SIZE} />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-lg font-yunoo-semibold text-foreground">
            {name}
          </Text>
          {role === "" ? null : (
            <Text numberOfLines={1} className="text-sm text-foreground-muted">
              {role}
            </Text>
          )}
        </View>
      </View>
      <SegmentedControl
        options={[
          {
            value: "threads",
            label: gt({ context: "a bot's threads, besides its chat" })`Threads`,
          },
          {
            value: "for-you",
            label:
              content.waiting > 0
                ? gt`For you ${{ count: content.waiting }}`
                : gt({ context: "inbox list of decisions waiting" })`For you`,
          },
          { value: "issues", label: gt({ context: "tickets of an issue tracker" })`Issues` },
        ]}
        selected={tab}
        onSelect={setTab}
      />
      <View className="mt-2">
        {tab === "threads" ? (
          list.ungrouped.length === 0 && list.groups.length === 0 ? (
            <Empty text={gt`${{ name }} has no other thread yet.`} />
          ) : (
            // The rows bring the screen's side margins with them.
            <View className="-mx-5">
              {list.ungrouped.map(renderTask)}
              {list.hasMore ? (
                <Pressable
                  accessibilityRole="link"
                  className="px-5 py-3 active:opacity-60"
                  onPress={() =>
                    open({
                      name: "Bot",
                      params: {
                        environmentId: String(environmentId),
                        botId: String(entry.bot.id),
                        view: "threads",
                      },
                    })
                  }
                >
                  <Text className="text-base text-primary-text">
                    {gt`More threads on the page of ${{ name }}`}
                  </Text>
                </Pressable>
              ) : null}
              <BotTaskGroups
                groups={list.groups}
                actions={groupActions}
                onSetOpen={list.setGroupOpen}
                renderTask={renderTask}
              />
            </View>
          )
        ) : tab === "for-you" ? (
          content.inbox.length === 0 ? (
            <Empty text={gt`Nothing from ${{ name }} is waiting for you.`} />
          ) : (
            content.inbox.map(({ environmentId: itemEnvironmentId, item }) => (
              <InboxRow
                key={item.id}
                environmentId={itemEnvironmentId}
                item={item}
                done={false}
                onPress={() =>
                  open({
                    name: "InboxItem",
                    params: { environmentId: itemEnvironmentId, itemId: item.id },
                  })
                }
              />
            ))
          )
        ) : content.linkedIssues.length === 0 ? (
          <Empty text={gt`No issue for ${{ name }}.`} />
        ) : (
          content.linkedIssues.map((issue) => (
            <Pressable
              key={`${issue.host}/${issue.scope}/${issue.key}`}
              accessibilityRole="button"
              className="flex-row items-baseline gap-3 py-3 active:opacity-60"
              onPress={() =>
                open({
                  name: "Issue",
                  params: {
                    environmentId: String(environmentId),
                    projectId: String(issue.projectId),
                    tracker: issue.tracker,
                    host: issue.host,
                    scope: issue.scope,
                    issueKey: issue.key,
                  },
                })
              }
            >
              <Text className="text-sm text-foreground-muted">{issue.displayKey}</Text>
              <Text numberOfLines={2} className="min-w-0 flex-1 text-base text-foreground">
                {issue.title ?? issue.displayKey}
              </Text>
            </Pressable>
          ))
        )}
      </View>
      <View className="mt-4">
        <Button
          label={gt({
            context: "button, opens the bot's page: profile, projects, memory, tasks",
          })`Bot settings`}
          onPress={() =>
            open({
              name: "Bot",
              params: { environmentId: String(environmentId), botId: String(entry.bot.id) },
            })
          }
        />
      </View>
    </>
  );
}

/** The bot's sheet, from its chat: its threads, what waits for you from it, its issues, its page. */
export function BotSheet({ route }: StaticScreenProps<BotPageParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const lookup = useBotLookup(
    EnvironmentId.make(route.params.environmentId),
    BotId.make(route.params.botId),
  );
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <AppBar
        title=""
        hideBottomBorder
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={gt`Close`}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="px-5 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 16 }}
      >
        {lookup.status === "found" ? (
          <BotSheetContent entry={lookup.entry} />
        ) : lookup.status === "loading" ? (
          <AppActivityIndicator colorClassName="accent-icon-muted" />
        ) : (
          <Empty
            text={
              lookup.status === "unreachable"
                ? gt`${{ machine: lookup.label }} is not answering.`
                : lookup.status === "disabled"
                  ? gt`This environment is disabled.`
                  : gt`This bot no longer exists.`
            }
          />
        )}
      </ScrollView>
    </View>
  );
}
