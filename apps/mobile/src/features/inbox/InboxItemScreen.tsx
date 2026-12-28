import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  inboxAskText,
  inboxDecisionText,
  inboxReportHeading,
} from "@yunoo/client-runtime/state/inbox";
import {
  type EnvironmentId,
  type InboxItem,
  type InboxItemId,
  isInboxUpdate,
} from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { Option } from "effect";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useAutomationInbox, useAutomationItem } from "../../state/automation-inbox";
import { findWorkflowQuestion, useWorkflowQuestions } from "../../state/code-workflows";
import { inboxEnvironment, useInbox, useInboxBotName, useInboxItem } from "../../state/inbox";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useOpenThread } from "../threads/thread-inspector-navigation";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { AutomationRequest } from "./AutomationRequest";
import { InboxBotExchange } from "./InboxBotExchange";
import { InboxDecision } from "./InboxDecision";
import { InboxLinkRow } from "./InboxLinkRow";
import { InboxFaces } from "./InboxRow";
import { formatInboxTime } from "./inbox-time";
import { inboxTicketLine } from "./inbox-ticket";
import { WorkflowQuestionPage } from "./WorkflowQuestion";
import {
  inboxItemKey,
  type InboxItemParams,
  missingInboxItemView,
  parseInboxItemParams,
} from "./inbox-item-route";

const PAGE_PADDING = "px-5";

function TicketLine(props: {
  readonly environmentId: EnvironmentId;
  readonly item: InboxItem;
  readonly done: boolean;
}) {
  const { environmentId, item } = props;
  const openLink = useOpenPullRequest({
    context: { environmentId: String(environmentId), projectId: String(item.projectId) },
  });
  const openThread = useOpenThread();
  const url = item.ticket?.url ?? null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={inboxTicketLine(item)}
      onPress={() =>
        url === null ? openThread({ environmentId, threadId: item.threadId }) : void openLink(url)
      }
      className="flex-row items-center gap-3 self-start py-1 active:opacity-60"
    >
      <InboxFaces environmentId={environmentId} item={item} done={props.done} size={24} />
      <Text textRole="body" numberOfLines={1} className="min-w-0 shrink text-foreground-muted">
        {inboxTicketLine(item)}
      </Text>
    </Pressable>
  );
}

function DoneState(props: { readonly environmentId: EnvironmentId; readonly item: InboxItem }) {
  const { environmentId, item } = props;
  const m = useMessages();
  const locale = useFormattingLocale();
  const botName = useInboxBotName(environmentId);
  const question = inboxAskText(item, botName, m).question;
  const decision = inboxDecisionText(item, botName, m);
  return (
    <View className={`gap-2 ${PAGE_PADDING}`}>
      <Text accessibilityRole="header" className="font-yunoo-bold text-3xl">
        {markdownExcerpt(decision ?? question)}
      </Text>
      {decision === null ? null : (
        <Text textRole="body" className="text-foreground-muted">
          {markdownExcerpt(question)}
        </Text>
      )}
      {item.doneAt === null ? null : (
        <Text textRole="caption" className="text-foreground-muted">
          {formatInboxTime(item.doneAt, locale)}
        </Text>
      )}
    </View>
  );
}

/** What a bot reports, or what changed: its first line in large type, then the whole text. */
export function InboxReport(props: {
  readonly environmentId: EnvironmentId;
  readonly item: InboxItem;
}) {
  const { environmentId, item } = props;
  const m = useMessages();
  const botName = useInboxBotName(environmentId);
  const styles = useMarkdownPreviewStyles();
  const openLink = useOpenPullRequest({
    context: { environmentId: String(environmentId), projectId: String(item.projectId) },
  });
  const detail = item.kind === "task-done" ? item.result : item.summary;
  return (
    <View className={`gap-2 ${PAGE_PADDING}`}>
      <Text accessibilityRole="header" className="font-yunoo-bold text-3xl">
        {inboxReportHeading(item, inboxAskText(item, botName, m).question)}
      </Text>
      {detail.trim() === "" ? null : (
        <SelectableMarkdownText
          markdown={detail}
          textStyle={styles.nativeTextStyle}
          onLinkPress={(href) => void openLink(href)}
        />
      )}
    </View>
  );
}

function OpenChatRow(props: { readonly environmentId: EnvironmentId; readonly item: InboxItem }) {
  const { environmentId, item } = props;
  const gt = useGT();
  const openThread = useOpenThread();
  const botName = useInboxBotName(environmentId)(item.botId);
  return (
    <InboxLinkRow
      label={botName === null ? gt`Open the chat` : gt`Open ${{ bot: botName }}'s chat`}
      onPress={() => openThread({ environmentId, threadId: item.threadId })}
    />
  );
}

function Missing() {
  const gt = useGT();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  return (
    <View className="flex-1 items-center justify-center gap-5 px-8">
      <Text textRole="title" className="text-center font-yunoo-bold">
        {gt`This item no longer exists.`}
      </Text>
      <View className="items-center">
        <Button
          tone="primary"
          label={gt`Back to the inbox`}
          onPress={() => {
            selectTab("inbox");
            if (navigation.canGoBack()) navigation.goBack();
            else navigation.dispatch(StackActions.replace("Home"));
          }}
        />
      </View>
    </View>
  );
}

function MachineOffline(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { presentation } = useEnvironmentPresentation(props.environmentId);
  const retry = useRetryEnvironment();
  const machine =
    presentation?.entry.target.label ?? gt({ context: "fallback environment name" })`Environment`;
  return (
    <View className="flex-1 items-center justify-center gap-5 px-8">
      <Text textRole="title" className="text-center font-yunoo-bold">
        {gt`${{ machine }} is offline. Try again when it answers.`}
      </Text>
      <View className="items-center">
        <Button tone="primary" label={gt`Retry`} onPress={() => void retry(props.environmentId)} />
      </View>
    </View>
  );
}

function InboxItemPage(props: { readonly environmentId: EnvironmentId; readonly item: InboxItem }) {
  const { environmentId, item } = props;
  const insets = useSafeAreaInsets();
  const done = item.doneAt !== null;
  const entry = { environmentId, item };
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      className="flex-1 bg-screen"
      contentContainerClassName="gap-3 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      <View className={PAGE_PADDING}>
        <TicketLine environmentId={environmentId} item={item} done={done} />
      </View>
      {isInboxUpdate(item) ? (
        <InboxReport environmentId={environmentId} item={item} />
      ) : done ? (
        <DoneState environmentId={environmentId} item={item} />
      ) : (
        <InboxDecision entry={entry} layout="stack" />
      )}
      <View className={`mt-3 ${PAGE_PADDING}`}>
        <View className="border-t border-border pt-1">
          {item.kind === "between-bots" ? (
            <InboxBotExchange environmentId={environmentId} item={item} />
          ) : null}
          <OpenChatRow environmentId={environmentId} item={item} />
        </View>
      </View>
    </ScrollView>
  );
}

function InboxItemRoute(props: {
  readonly environmentId: EnvironmentId;
  readonly itemId: InboxItemId;
}) {
  const { environmentId, itemId } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const { loaded, offlineEnvironmentIds } = useInbox();
  const entry = useInboxItem(environmentId, itemId);
  const automations = useAutomationInbox();
  const request = useAutomationItem(environmentId, itemId);
  // One that left the list while on screen stays there as it was, with nothing left to choose.
  const [lastRequest, setLastRequest] = useState(request);
  if (request !== null && request !== lastRequest) setLastRequest(request);
  const workflows = useWorkflowQuestions();
  const asked = findWorkflowQuestion(workflows, environmentId, itemId)?.item ?? null;
  const [lastAsked, setLastAsked] = useState(asked);
  if (asked !== null && asked !== lastAsked) setLastAsked(asked);
  const markRead = useAtomCommand(inboxEnvironment.markRead, { reportFailure: false });
  const marked = useRef<string | null>(null);
  const unread = entry !== null && entry.item.readAt === null && entry.item.doneAt === null;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- tells the server once per opened item; the list then clears the unread dot
  useEffect(() => {
    if (!unread || marked.current === itemId) return;
    marked.current = itemId;
    void markRead({ environmentId, input: { ids: [itemId], read: true } });
  }, [unread, itemId, environmentId, markRead]);
  const missing = missingInboxItemView({
    loaded: loaded && automations.loaded && !workflows.loading.includes(environmentId),
    offline: offlineEnvironmentIds.includes(environmentId),
  });

  return (
    <View className="flex-1 bg-screen">
      <AppBar title="" onBack={() => navigation.goBack()} />
      <NativeStackScreenOptions
        options={{ headerBackTitle: gt`Inbox`, headerBackButtonDisplayMode: "default" }}
      />
      {entry !== null ? (
        <InboxItemPage environmentId={environmentId} item={entry.item} />
      ) : lastRequest !== null ? (
        <AutomationRequest
          environmentId={environmentId}
          item={request ?? lastRequest}
          hasLeft={request === null}
        />
      ) : lastAsked !== null ? (
        <WorkflowQuestionPage
          // Asked again by the same step, it is another question: it starts afresh.
          key={(asked ?? lastAsked).createdAt}
          environmentId={environmentId}
          item={asked ?? lastAsked}
          hasLeft={asked === null}
        />
      ) : missing === "offline" ? (
        <MachineOffline environmentId={environmentId} />
      ) : missing === "gone" ? (
        <Missing />
      ) : (
        <View className="flex-1 items-center justify-center">
          <AppActivityIndicator />
        </View>
      )}
    </View>
  );
}

/** The page of one inbox item: what is asked, the decision, and the way to its chat. */
export function InboxItemScreen({ route }: StaticScreenProps<InboxItemParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const ids = parseInboxItemParams(route.params);
  if (Option.isSome(ids)) {
    const { environmentId, itemId } = ids.value;
    // Another item can take the place of this one in the same page: it starts afresh.
    return <InboxItemRoute key={inboxItemKey(environmentId, itemId)} {...ids.value} />;
  }
  return (
    <View className="flex-1 bg-screen">
      <AppBar title="" onBack={() => navigation.goBack()} />
      <NativeStackScreenOptions
        options={{ headerBackTitle: gt`Inbox`, headerBackButtonDisplayMode: "default" }}
      />
      <Missing />
    </View>
  );
}
