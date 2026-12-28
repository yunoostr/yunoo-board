import { useAtomValue } from "@effect/atom-react";
import {
  type QueuedThreadLink,
  type QueuedThreadReason,
  queuedThreadLinkLabel,
  queuedThreadSentence,
  queuedThreadTitle,
  queuedThreadView,
} from "@yunoo/client-runtime/state/queued-thread";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, type ThreadId } from "@yunoo/contracts";
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { ThreadDot, useThreadDot } from "../../components/ThreadDot";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useEnvironmentBots } from "../../state/bot-directory";
import { useEnvironmentScopeDenied } from "../../state/session";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useComposerDraft } from "../../state/use-composer-drafts";
import { ReadOnlyComposerBar } from "./ReadOnlyComposerBar";
import { queuedThreadFailure } from "./queuedThreadFailure";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

/** From here on, a row's state goes under its title and the buttons scroll with the rest. */
const LARGE_TEXT_SCALE = 1.5;

/** 18 at the default text size, and it stops growing where it would take the title's place. */
function useDotSize() {
  const { fontScale } = useWindowDimensions();
  return Math.min(36, 18 * fontScale);
}

/** The thread to go to so that this one can start, and what the button to it says. */
function useWayOut(
  reason: QueuedThreadReason,
): { readonly threadId: ThreadId; readonly label: string } | null {
  const gt = useGT();
  switch (reason.type) {
    case "question":
      return {
        threadId: reason.openThreadId,
        label: gt({ context: "verb, a question" })`Answer`,
      };
    case "failed":
      return { threadId: reason.openThreadId, label: gt`See the failure` };
    case "pull_request_closed":
    case "awaited_removed":
      return { threadId: reason.openThreadId, label: gt`Open the thread` };
    default:
      return null;
  }
}

function CardButton(props: {
  readonly label: string;
  readonly primary?: boolean;
  readonly busy?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.busy === true, busy: props.busy === true }}
      disabled={props.busy}
      hitSlop={4}
      onPress={props.onPress}
      className={cn(
        "min-h-[40px] justify-center rounded-full border px-4 py-2 active:opacity-70",
        props.primary ? "border-primary bg-primary" : "border-border bg-screen",
      )}
    >
      <Text
        className={cn(
          "font-yunoo-medium text-base",
          props.primary
            ? "text-primary-foreground"
            : props.busy
              ? "text-foreground-muted"
              : "text-foreground",
        )}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function LinkedThreadRow(props: {
  readonly link: QueuedThreadLink;
  readonly groupId: string | undefined;
  readonly separated: boolean;
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  const { link } = props;
  const messages = useMessages();
  const { fontScale } = useWindowDimensions();
  const dotSize = useDotSize();
  const stacked = fontScale >= LARGE_TEXT_SCALE;
  const label = queuedThreadLinkLabel(link, messages);
  const group = link.thread?.group;
  const place = group == null || group.id === props.groupId ? null : group.name;
  const deleted = link.blocker === "deleted";
  const state =
    label === null ? null : <Text className="text-sm text-foreground-muted">{label}</Text>;
  return (
    <Pressable
      accessible
      accessibilityRole={deleted ? "text" : "button"}
      accessibilityLabel={[link.title, place, label].filter(Boolean).join(", ")}
      disabled={deleted}
      onPress={() => props.onOpen(link.threadId)}
      className={cn(
        "min-h-[49px] flex-row items-center gap-3 px-4 py-2 active:opacity-70",
        props.separated && "border-t border-border-subtle",
      )}
    >
      <View className="shrink-0" style={{ width: dotSize, height: dotSize }}>
        {link.state === null ? null : <ThreadDot state={link.state} size={dotSize} />}
      </View>
      <View className="min-w-0 flex-1">
        <Text numberOfLines={2} className="text-base text-foreground">
          {link.title}
        </Text>
        {place === null ? null : (
          <Text numberOfLines={1} className="text-sm text-foreground-muted">
            {place}
          </Text>
        )}
        {stacked ? state : null}
      </View>
      <View className="shrink-0 flex-row items-center gap-1.5">
        {stacked ? null : state}
        {deleted ? null : (
          <SymbolView name="chevron.right" size={14} tintColorClassName="accent-chevron" />
        )}
      </View>
    </Pressable>
  );
}

function LinkedThreads(props: {
  readonly title: string;
  readonly links: ReadonlyArray<QueuedThreadLink>;
  readonly groupId: string | undefined;
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  if (props.links.length === 0) return null;
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" className="font-yunoo-medium text-sm text-foreground-muted">
        {props.title}
      </Text>
      <View className="overflow-hidden rounded-2xl border border-border-subtle bg-screen">
        {props.links.map((link, index) => (
          <LinkedThreadRow
            key={link.threadId}
            link={link}
            groupId={props.groupId}
            separated={index > 0}
            onOpen={props.onOpen}
          />
        ))}
      </View>
    </View>
  );
}

/** Start now, Change, and the way to the thread that holds this one back. */
function QueuedThreadActions(props: {
  readonly thread: EnvironmentThreadShell;
  readonly reason: QueuedThreadReason;
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  const { thread, reason } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const messages = useMessages();
  const wayOut = useWayOut(reason);
  // Offline, the buttons stay and say why nothing happens.
  const denied = useEnvironmentScopeDenied(thread.environmentId, AuthOrchestrationOperateScope);
  const startQueued = useAtomCommand(threadEnvironment.startQueued, { reportFailure: false });
  const [starting, setStarting] = useState(false);
  // Two taps can land before a re-render; this guard is synchronous.
  const inFlight = useRef(false);
  const start = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setStarting(true);
    void Haptics.selectionAsync();
    const result = await startQueued({
      environmentId: thread.environmentId,
      input: { threadId: thread.id },
    });
    inFlight.current = false;
    setStarting(false);
    const failure = queuedThreadFailure(result, messages);
    if (failure === null) return;
    Dialog.alert(
      failure.unanswered ? gt`The thread may not have started` : gt`Could not start the thread`,
      failure.text,
    );
  };
  if (wayOut === null && denied) return null;
  return (
    <View className="flex-row flex-wrap gap-2.5">
      {wayOut === null ? null : (
        <CardButton primary label={wayOut.label} onPress={() => props.onOpen(wayOut.threadId)} />
      )}
      {denied ? null : (
        <>
          <CardButton
            label={starting ? gt`Starting…` : gt`Start now`}
            busy={starting}
            onPress={() => void start()}
          />
          <CardButton
            label={
              reason.type === "removed"
                ? gt`Put back in the queue`
                : gt({ context: "verb, changes which threads this one waits for" })`Change`
            }
            onPress={() =>
              navigation.navigate("QueuedThread", {
                environmentId: thread.environmentId,
                threadId: thread.id,
              })
            }
          />
        </>
      )}
    </View>
  );
}

/**
 * What stands above the composer of a thread that has not started: why it waits, the threads it
 * waits for, those that wait for it, and how to start it.
 */
export function QueuedThreadCard(props: {
  readonly thread: EnvironmentThreadShell;
  readonly maxHeight: number;
}) {
  const { thread } = props;
  const gt = useGT();
  const messages = useMessages();
  const { fontScale } = useWindowDimensions();
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const bots = useEnvironmentBots(thread.environmentId);
  const openLinkedThread = useOpenLinkedThread();
  const dot = useThreadDot(thread);
  const dotSize = useDotSize();
  const view = queuedThreadView(thread, threads);
  if (view === null) return null;
  const { reason, waitsFor, next } = view;
  const open = (threadId: ThreadId) =>
    openLinkedThread({
      environmentId: String(thread.environmentId),
      threadId: String(threadId),
    });
  const bot = bots.find(({ id }) => id === thread.source.botId) ?? null;
  const actions = <QueuedThreadActions thread={thread} reason={reason} onOpen={open} />;
  const largeText = fontScale >= LARGE_TEXT_SCALE;
  return (
    <View
      className="mx-3 mb-2 gap-4 overflow-hidden rounded-3xl border border-border bg-card-alt py-4"
      style={{ maxHeight: props.maxHeight }}
    >
      <ScrollView
        className="shrink grow-0"
        contentContainerClassName="gap-3.5 px-4"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        alwaysBounceVertical={false}
      >
        <View accessible className="gap-1">
          <View className="flex-row items-center gap-2.5">
            <ThreadDot state={dot.state} size={dotSize} />
            <Text className="shrink font-yunoo-bold text-base text-foreground">
              {queuedThreadTitle(reason, messages)}
            </Text>
          </View>
          <Text className="text-base text-foreground-muted">
            {queuedThreadSentence(reason, bot, messages)}
          </Text>
        </View>
        <LinkedThreads
          title={gt({ context: "label before the threads this one waits for" })`Waits for`}
          links={waitsFor}
          groupId={thread.group?.id}
          onOpen={open}
        />
        <LinkedThreads
          title={gt({ context: "label before the threads that start after this one" })`Next`}
          links={next}
          groupId={thread.group?.id}
          onOpen={open}
        />
        {largeText ? actions : null}
      </ScrollView>
      {largeText ? null : <View className="px-4">{actions}</View>}
    </View>
  );
}

/** Where the composer stands until the thread starts. What was typed stays in the thread's draft. */
export function QueuedThreadComposerBar(props: {
  readonly thread: EnvironmentThreadShell;
  readonly contentMaxWidth: number | undefined;
  readonly bottomInset: number;
}) {
  const gt = useGT();
  const draft = useComposerDraft(scopedThreadKey(props.thread.environmentId, props.thread.id));
  return (
    <View
      className="w-full self-center px-3 pt-1.5"
      style={{ maxWidth: props.contentMaxWidth, paddingBottom: props.bottomInset + 6 }}
    >
      <ReadOnlyComposerBar>
        <SymbolView name="plus" size={18} tintColorClassName="accent-foreground-muted" />
        <View accessible className="min-h-9 min-w-0 flex-1 justify-center py-1">
          <Text className="text-base text-foreground-muted">
            {gt`Start this thread first to write in it`}
          </Text>
          {draft.text.trim() === "" && draft.attachments.length === 0 ? null : (
            <Text className="text-sm text-foreground-muted">
              {gt`Your draft is kept until then.`}
            </Text>
          )}
        </View>
      </ReadOnlyComposerBar>
    </View>
  );
}
