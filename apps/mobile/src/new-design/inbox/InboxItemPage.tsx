import { StackActions, type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { readWorkflowQuestion } from "@yunoo/client-runtime/workflows";
import type { EnvironmentId, InboxItemId } from "@yunoo/contracts";
import { Option } from "effect";
import { useGT } from "gt-react-native";
import { type ReactNode, useEffect } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RelativeTime } from "../../components/RelativeTime";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useRetryEnvironment } from "../../features/connection/useRetryEnvironment";
import { isWebAddress } from "../../features/inbox/automationAhead.logic";
import {
  AutomationRequestActions,
  type AutomationRequestProps,
  AutomationRequestText,
} from "../../features/inbox/AutomationRequest";
import { useItemTitle, useOriginText } from "../../features/inbox/automationRequestText";
import {
  inboxItemKey,
  type InboxItemParams,
  inboxItemThread,
  parseInboxItemParams,
} from "../../features/inbox/inbox-item-route";
import { InboxItemScreen, useLinkedInboxItem } from "../../features/inbox/InboxItemScreen";
import { askedIn } from "../../features/inbox/questionBlocks";
import {
  WorkflowQuestionBody,
  type WorkflowQuestionProps,
} from "../../features/inbox/WorkflowQuestion";
import { useSelectWorkspaceTab } from "../../features/layout/workspace/useSelectWorkspaceTab";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useInFramePage } from "../frame/new-frame-context";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { RowFormSurface } from "../rows/RowFormSurface";
import { InboxFace } from "./InboxFace";
import type { InboxEntry } from "./useInboxEntries";

interface Way {
  readonly label: string;
  readonly onPress: () => void;
}

/** What no bot asks in a thread: who asks and what, the whole text, then the answers at the foot. */
function RequestPage(props: {
  readonly entry: InboxEntry;
  readonly decided: boolean;
  readonly question: string;
  /** Who wrote the question, or when it was asked. */
  readonly note?: ReactNode;
  /** The pages it leads to. */
  readonly ways: ReadonlyArray<Way>;
  readonly text?: ReactNode;
  /** After the text, so that nobody answers without going past it. */
  readonly answers: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      showsVerticalScrollIndicator={false}
      // With the reason's keyboard up, a tap on a choice answers; it does not only put it away.
      keyboardShouldPersistTaps="handled"
      className="flex-1 bg-nd-canvas"
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: 8,
        paddingBottom: Math.max(insets.bottom, 12),
      }}
    >
      <View
        className="flex-row"
        style={{ gap: ND.rowGap, paddingHorizontal: ND.gutter, paddingBottom: 16 }}
      >
        <InboxFace entry={props.entry} decided={props.decided} size={ND.headerFace} />
        <View className="min-w-0 flex-1 justify-center" style={{ minHeight: ND.headerFace }}>
          <NdText accessibilityRole="header" weight="semibold">
            {props.question}
          </NdText>
          {props.note === undefined ? null : (
            <NdText size="secondary" className="text-nd-muted">
              {props.note}
            </NdText>
          )}
        </View>
      </View>
      {props.text === undefined ? null : (
        <View className="gap-4" style={{ paddingHorizontal: ND.gutter, paddingBottom: 12 }}>
          {props.text}
        </View>
      )}
      {props.ways.map(({ label, onPress }) => (
        <NdRow key={label} title={label} chevron onPress={onPress} />
      ))}
      <View className="flex-1 gap-3" style={{ paddingHorizontal: ND.bubbleGutter, paddingTop: 16 }}>
        {props.answers}
      </View>
    </ScreenScrollView>
  );
}

function AutomationRequestPage(props: AutomationRequestProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const originText = useOriginText();
  const { environmentId, hasLeft, item } = props;
  const titleFrom = item.kind === "approval" ? askedIn(item).titleFrom : undefined;
  const about = item.kind === "failure" ? undefined : item.about;
  return (
    <RequestPage
      entry={{ source: "automation", environmentId, item }}
      decided={item.doneAt !== null || hasLeft}
      question={useItemTitle({ environmentId, item })}
      note={titleFrom === undefined ? undefined : originText(titleFrom, true)}
      text={<AutomationRequestText {...props} />}
      ways={[
        ...(about === undefined || !isWebAddress(about.url)
          ? []
          : [
              {
                label: gt`Open ${{ item: about.name }}`,
                onPress: () => void tryOpenWebLink(about.url),
              },
            ]),
        {
          label: gt`See the automation`,
          onPress: () =>
            navigation.navigate("Automation", { environmentId, automationId: item.automationId }),
        },
      ]}
      answers={
        <>
          <View className="flex-1" />
          <AutomationRequestActions {...props} />
        </>
      }
    />
  );
}

function WorkflowRequestPage(props: WorkflowQuestionProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, hasLeft, item } = props;
  return (
    <RequestPage
      entry={{ source: "workflow", environmentId, item }}
      decided={hasLeft}
      question={readWorkflowQuestion(item.question).title}
      note={<RelativeTime timestamp={item.createdAt} />}
      ways={[
        {
          label: gt`See the run`,
          onPress: () =>
            navigation.navigate("WorkflowRun", { environmentId, runId: item.run.runId }),
        },
      ]}
      answers={<WorkflowQuestionBody {...props} bare />}
    />
  );
}

function Missing() {
  const gt = useGT();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  return (
    <NdEmptyState
      action={{
        label: gt`Back to the inbox`,
        onPress: () => {
          selectTab("inbox");
          if (navigation.canGoBack()) navigation.goBack();
          else navigation.dispatch(StackActions.replace("Home"));
        },
      }}
    >
      {gt`This item no longer exists.`}
    </NdEmptyState>
  );
}

function MachineOffline({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { presentation } = useEnvironmentPresentation(environmentId);
  const retry = useRetryEnvironment();
  const machine =
    presentation?.entry.target.label ?? gt({ context: "fallback environment name" })`Environment`;
  return (
    <NdEmptyState action={{ label: gt`Retry`, onPress: () => void retry(environmentId) }}>
      {gt`${{ machine }} is offline. Try again when it answers.`}
    </NdEmptyState>
  );
}

function Page(props: { readonly title: string; readonly children: ReactNode }) {
  const navigation = useNavigation();
  return (
    <RowFormSurface>
      <View className="flex-1 bg-nd-canvas">
        <AppBar title={props.title} onBack={() => navigation.goBack()} />
        {props.children}
      </View>
    </RowFormSurface>
  );
}

function OpenedItem(props: {
  readonly environmentId: EnvironmentId;
  readonly itemId: InboxItemId;
}) {
  const { environmentId, itemId } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const { asked, entry, lastAsked, lastRequest, missing, request } = useLinkedInboxItem(
    environmentId,
    itemId,
  );
  const threadId = entry?.item.threadId;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a link opens before the list says the item belongs to a thread, whose conversation then takes the place of this page
  useEffect(() => {
    if (threadId === undefined) return;
    const { name, params } = inboxItemThread(environmentId, { id: itemId, threadId });
    navigation.dispatch(StackActions.replace(name, params));
  }, [navigation, environmentId, itemId, threadId]);
  if (threadId === undefined && lastRequest !== null) {
    return (
      <Page title={lastRequest.automationName}>
        <AutomationRequestPage
          environmentId={environmentId}
          item={request ?? lastRequest}
          hasLeft={request === null}
        />
      </Page>
    );
  }
  if (threadId === undefined && lastAsked !== null) {
    return (
      <Page title={lastAsked.run.workflow}>
        <WorkflowRequestPage
          // Asked again by the same step, it is another question: it starts afresh.
          key={(asked ?? lastAsked).createdAt}
          environmentId={environmentId}
          item={asked ?? lastAsked}
          hasLeft={asked === null}
        />
      </Page>
    );
  }
  return (
    <Page title={gt`Inbox`}>
      {threadId === undefined && missing === "offline" ? (
        <MachineOffline environmentId={environmentId} />
      ) : threadId === undefined && missing === "gone" ? (
        <Missing />
      ) : (
        <View className="flex-1 items-center justify-center">
          <AppActivityIndicator />
        </View>
      )}
    </Page>
  );
}

function InboxItemPage({ route }: StaticScreenProps<InboxItemParams>) {
  const gt = useGT();
  const ids = parseInboxItemParams(route.params);
  if (Option.isNone(ids)) {
    return (
      <Page title={gt`Inbox`}>
        <Missing />
      </Page>
    );
  }
  const { environmentId, itemId } = ids.value;
  // Another item can take the place of this one in the same page: it starts afresh.
  return <OpenedItem key={inboxItemKey(environmentId, itemId)} {...ids.value} />;
}

/** An item of the inbox, in the design the phone shows. */
export function InboxItemRouteScreen(props: StaticScreenProps<InboxItemParams>) {
  return useInFramePage() ? <InboxItemPage {...props} /> : <InboxItemScreen {...props} />;
}
