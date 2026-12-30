import type { EnvironmentId } from "@yunoo/contracts";
import { plural, part, useGT } from "gt-react-native";
import { useNavigationState } from "@react-navigation/native";
import { useRef, useState } from "react";
import { View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { useFrameScrollToTop } from "../../new-design/frame/scroll-to-top";
import { useAutomationInbox } from "../../state/automation-inbox";
import { useWorkflowQuestions } from "../../state/code-workflows";
import { useInbox } from "../../state/inbox";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { PushPermissionRow } from "../push/PushPermissionRow";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { AutomationRequestRow } from "./AutomationRequestRow";
import { InboxRow } from "./InboxRow";
import { inboxPage } from "./inbox-page";
import { inboxItemKey, openInboxItemKey } from "./inbox-item-route";
import { WorkflowQuestionRow } from "./WorkflowQuestion";

type InboxList = "for-you" | "done";

function OfflineNotice(props: {
  readonly environmentId: EnvironmentId;
  /** The machine sent no list since the app opened, so there is nothing of it to be out of date. */
  readonly unanswered: boolean;
}) {
  const gt = useGT();
  const { presentation } = useEnvironmentPresentation(props.environmentId);
  const machine = presentation?.entry.target.label ?? "";
  return (
    <Text textRole="caption" className="text-foreground-muted">
      {props.unanswered
        ? gt`${{ machine }} did not answer.`
        : gt`${{ machine }} is offline. Its items may be out of date.`}
    </Text>
  );
}

/** Why questions of the workflows written in code may be missing. */
function WorkflowsNotice(props: {
  readonly environmentId: EnvironmentId;
  /** Too many wait for the machine to list them all; else its list could not be read. */
  readonly isCut: boolean;
}) {
  const gt = useGT();
  const { presentation } = useEnvironmentPresentation(props.environmentId);
  const machine = presentation?.entry.target.label ?? "";
  return (
    <Text textRole="caption" className="text-foreground-muted">
      {props.isCut
        ? gt`Too many runs wait on ${{ machine }} to list them all: the oldest questions of the workflows written in code may be missing here. They show as you answer the others.`
        : gt`The workflows written in code on ${{ machine }} could not be read.`}
    </Text>
  );
}

/** The Inbox tab: the decisions that wait for the owner, and the ones already taken. */
export function InboxScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabControls();
  const selectDetail = useSelectWorkspaceDetail();
  const { layout } = useAdaptiveWorkspaceLayout();
  const openItemKey = useNavigationState(openInboxItemKey);
  const inbox = useInbox();
  const { othersCount, offlineEnvironmentIds, unansweredEnvironmentIds } = inbox;
  const automations = useAutomationInbox();
  const workflows = useWorkflowQuestions();
  const loaded = inbox.loaded && automations.loaded && workflows.loading.length === 0;
  const pending = inboxPage(inbox.pending, automations.waiting, workflows.entries, "createdAt");
  // A workflow's run keeps what it was answered: its question is not listed again.
  const done = inboxPage(inbox.done, automations.done, [], "doneAt");
  const [list, setList] = useState<InboxList>("for-you");
  // The new design's header has the title.
  const newFrame = useNewFrame();
  const scrollRef = useRef<ScrollViewInstance>(null);
  useFrameScrollToTop(() => scrollRef.current?.scrollTo({ y: 0, animated: true }));
  const entries = list === "for-you" ? pending : done;
  return (
    <ScrollView
      ref={scrollRef}
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1 bg-screen"
      contentContainerClassName="px-5 pt-4"
      contentContainerStyle={{
        paddingBottom: Math.max(Math.max(insets.bottom, 18) + 18, workspace?.bottomClearance ?? 0),
      }}
    >
      {newFrame ? null : (
        <Text
          accessibilityRole="header"
          maxFontSizeMultiplier={1.2}
          className="mb-4 text-[34px] font-yunoo-bold leading-[40px]"
        >
          {gt`Inbox`}
        </Text>
      )}
      <PushPermissionRow />
      <SegmentedControl
        options={[
          {
            value: "for-you",
            label:
              pending.length > 0
                ? gt`For you ${{ count: pending.length }}`
                : gt({ context: "inbox list of decisions waiting" })`For you`,
          },
          { value: "done", label: gt({ context: "inbox list of decisions taken" })`Done` },
        ]}
        selected={list}
        onSelect={setList}
      />
      {offlineEnvironmentIds.length > 0 ? (
        <View className="mt-3 gap-1">
          {offlineEnvironmentIds.map((environmentId) => (
            <OfflineNotice
              key={environmentId}
              environmentId={environmentId}
              unanswered={unansweredEnvironmentIds.includes(environmentId)}
            />
          ))}
        </View>
      ) : null}
      {list === "for-you" && workflows.unread.length + workflows.cut.length > 0 ? (
        <View className="mt-3 gap-1">
          {workflows.unread.map((environmentId) => (
            <WorkflowsNotice key={environmentId} environmentId={environmentId} isCut={false} />
          ))}
          {workflows.cut.map((environmentId) => (
            <WorkflowsNotice key={environmentId} environmentId={environmentId} isCut />
          ))}
        </View>
      ) : null}
      {!loaded && entries.length === 0 ? (
        <View className="items-center py-16">
          <AppActivityIndicator />
        </View>
      ) : entries.length === 0 ? (
        <Text textRole="body" className="py-10 text-center text-foreground-muted">
          {list === "done"
            ? gt`No decision taken yet.`
            : offlineEnvironmentIds.length > 0
              ? gt`Nothing is waiting on the machines that can be reached.`
              : gt`Nothing is waiting for you.`}
        </Text>
      ) : (
        <View className="mt-2">
          {entries.map((entry) => {
            const { environmentId } = entry;
            const itemId = entry.item.id;
            const row = {
              done: list === "done",
              selected: layout.usesSplitView && openItemKey === inboxItemKey(environmentId, itemId),
              onPress: () => selectDetail({ name: "InboxItem", params: { environmentId, itemId } }),
            };
            const key = `${environmentId}/${itemId}`;
            return entry.source === "automation" ? (
              <AutomationRequestRow
                key={key}
                environmentId={environmentId}
                item={entry.item}
                {...row}
              />
            ) : entry.source === "workflow" ? (
              <WorkflowQuestionRow
                key={key}
                item={entry.item}
                selected={row.selected}
                onPress={row.onPress}
              />
            ) : (
              <InboxRow key={key} environmentId={environmentId} item={entry.item} {...row} />
            );
          })}
        </View>
      )}
      {list === "for-you" && othersCount > 0 ? (
        <Text textRole="body" className="mt-4 text-foreground-muted">
          {gt`${plural(
            { count: othersCount },
            {
              one: part`${{ count: othersCount }} other topic is moving without you`,
              other: part`${{ count: othersCount }} other topics are moving without you`,
            },
          )}`}
        </Text>
      ) : null}
    </ScrollView>
  );
}
