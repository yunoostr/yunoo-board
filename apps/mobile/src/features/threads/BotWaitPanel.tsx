import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { OpenBotRequest } from "@yunoo/client-runtime/state/botRequestAtoms";
import { isStillWaiting, requestsInWait } from "@yunoo/client-runtime/state/botRequests";
import {
  botReplyCount,
  botRequestFace,
  botRequestText,
  botSilenceText,
  botWaitInOrder,
  botWaitLayout,
  botWaitLine,
  botWaitTitle,
  makePressGuard,
  otherBotsLabel,
  showsBotSteps,
  SHOWN_WAIT_ROWS,
  silentTaskFailure,
} from "@yunoo/client-runtime/state/botWait";
import { isAtomCommandInterrupted } from "@yunoo/client-runtime/state/runtime";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import {
  AuthOrchestrationOperateScope,
  type BotMessage,
  type BotSilentTaskInput,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@yunoo/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import {
  type ComponentType,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  AccessibilityInfo,
  Keyboard,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  View,
} from "react-native";
import Animated, { FadeIn, type DerivedValue, useAnimatedStyle } from "react-native-reanimated";

import { BotFace } from "../../components/BotFace";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useEnvironmentBots } from "../../state/bot-directory";
import { botMailEnvironment } from "../../state/bot-mail";
import { useBotMailArrived, useBotQuestion, useBotRequests } from "../../state/bot-requests";
import {
  isWaitOpen,
  runSilentAction,
  setWaitChoice,
  useSilentActionBusy,
  useWaitChoice,
  useWaitPlaceKept,
  waitChoice,
} from "../../state/bot-wait-panel";
import { useQuietThreadShell, useThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useCloseChatSheet } from "../../new-design/chat/chatContext";
import { ND } from "../../new-design/metrics";
import type { NdTextProps } from "../../new-design/NdText";
import { AnswerButton, BotWaitQuestion } from "./BotWaitQuestion";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

const MAX_FACES = 6;
const HEADER_HEIGHT = "min-h-11";

interface PanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot: string | null;
  /** What asks the person something right there: the panel then holds on one line. */
  readonly yieldsTo: string | null;
  /** On its own over another card, instead of joined to the message field. */
  readonly detached: boolean;
  /** The keyboard is out for the message field: the panel holds on one line above it. */
  readonly composing: boolean;
  /** The keyboard is out. */
  readonly keyboardVisible: boolean;
  /** The room between the header and the message field, keyboard included. */
  readonly room: DerivedValue<number>;
  readonly onInputFocusChange: (focused: boolean) => void;
}

/** What this thread still waits for from other bots. */
export function useWaitRequests(threadRef: ScopedThreadRef): ReadonlyArray<OpenBotRequest> {
  const tracked = useBotRequests(threadRef);
  // An archived thread gets no reply: the server keeps them until it is open again.
  const archived = (useQuietThreadShell(threadRef)?.archivedAt ?? null) !== null;
  return archived ? [] : requestsInWait(tracked);
}

/** The bots this thread waits for, over the message field: gone once no reply can come any more. */
export function BotWaitPanel(props: PanelProps) {
  const { threadRef } = props;
  const arrived = useBotMailArrived(threadRef);
  const requests = useWaitRequests(threadRef);
  const waits = requests.length > 0;
  const placeKept = useWaitPlaceKept(scopedThreadKey(threadRef), arrived ? waits : null);
  useWaitAnnouncement(threadRef, requests);
  if (waits) return <WaitPanel {...props} requests={requests} />;
  return placeKept ? (
    <PanelFrame detached={props.detached} hidden>
      <View className={HEADER_HEIGHT} />
    </PanelFrame>
  ) : null;
}

function PanelFrame(props: {
  readonly detached: boolean;
  /** Only keeps the place. */
  readonly hidden?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <View
      {...(props.hidden
        ? {
            accessibilityElementsHidden: true,
            importantForAccessibility: "no-hide-descendants" as const,
            pointerEvents: "none" as const,
          }
        : {})}
      className={cn(
        "shrink-0 overflow-hidden border-border bg-card-alt",
        props.detached
          ? "mx-4 mb-2 rounded-[20px] border"
          : // The message field has its own space above: the panel stands on its edge.
            "-mb-1.5 mx-8 rounded-t-[20px] border-x border-t",
        props.hidden && "opacity-0",
      )}
    >
      {props.children}
    </View>
  );
}

export function useWaitTitle(
  environmentId: EnvironmentId,
  requests: ReadonlyArray<OpenBotRequest>,
) {
  const bots = useEnvironmentBots(environmentId);
  return botWaitTitle(requests, bots, useLocale(), useMessages());
}

/** Says who is waited for and what came, for a screen reader, as it changes; and when it is over. */
export function useWaitAnnouncement(
  { environmentId }: ScopedThreadRef,
  requests: ReadonlyArray<OpenBotRequest>,
) {
  const gt = useGT();
  const title = useWaitTitle(environmentId, requests);
  const count = botReplyCount(requests, useMessages());
  const said =
    requests.length === 0 ? null : count === null ? title : gt`${{ title }}. ${{ count }}`;
  const over = gt`No more replies to wait for`;
  const last = useRef<string | null | undefined>(undefined);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- speaks committed changes through the platform screen reader
  useEffect(() => {
    const before = last.current;
    last.current = said;
    // What was there when the thread opened is read with the screen.
    if (before === undefined || before === said) return;
    AccessibilityInfo.announceForAccessibility(said ?? over);
  }, [over, said]);
}

function WaitPanel(props: PanelProps & { readonly requests: ReadonlyArray<OpenBotRequest> }) {
  const { threadRef, requests, yieldsTo, room } = props;
  const { environmentId } = threadRef;
  const gt = useGT();
  const m = useMessages();
  const bots = useEnvironmentBots(environmentId);
  const threadKey = scopedThreadKey(threadRef);
  const choice = useWaitChoice(threadKey);
  const [openedDespite, setOpenedDespite] = useState<string | null>(null);
  const [allShown, setAllShown] = useState(false);
  /** The request whose answer the person writes: the keyboard is out for the panel then. */
  const [writingTo, setWritingTo] = useState<string | null>(null);

  const wanted = yieldsTo === null ? isWaitOpen(requests, choice) : openedDespite === yieldsTo;
  const held = props.composing || (props.keyboardVisible && writingTo === null);
  const open = wanted && !held;
  const toggle = () => {
    // Under the keyboard there is room for one line: opening the panel puts the keyboard away.
    if (held || writingTo !== null) Keyboard.dismiss();
    setWritingTo(null);
    if (yieldsTo !== null) setOpenedDespite(open ? null : yieldsTo);
    else setWaitChoice(threadKey, waitChoice(requests, !open));
  };

  const title = useWaitTitle(environmentId, requests);
  const line = botWaitLine(requests, title, m);
  const count = open ? botReplyCount(requests, m) : line.count;
  const text = open ? title : line.text;
  const ordered = botWaitInOrder(requests);
  const shown = ordered.slice(0, SHOWN_WAIT_ROWS);
  const others = ordered.slice(SHOWN_WAIT_ROWS);
  // What stood under the finger may have just moved: a press then is not for what took its place.
  const [pressGuard] = useState(makePressGuard);
  const layout = botWaitLayout(open, shown);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- times when the rows moved on the screen, which only a commit tells
  useLayoutEffect(() => pressGuard.show(layout), [layout, pressGuard]);

  // The last reply stays in sight above the panel, and the panel under the header.
  const contentHeight = useAnimatedStyle(() => ({
    maxHeight: Math.max(120, Math.min(320, room.value * 0.6)),
  }));
  const scroll = useRef<ScrollViewInstance>(null);
  // While the person writes an answer, the keyboard leaves room for that row alone.
  const alone = writingTo !== null && ordered.some(({ message }) => message.id === writingTo);
  const row = (request: OpenBotRequest) =>
    alone && request.message.id !== writingTo ? null : (
      <WaitRow
        key={request.message.id}
        request={request}
        environmentId={environmentId}
        bot={bots.find((bot) => bot.id === request.message.toBotId)}
        workspaceRoot={props.workspaceRoot}
        claimPress={pressGuard.claim}
        onWritingChange={(writing) => {
          setWritingTo((current) =>
            writing ? request.message.id : current === request.message.id ? null : current,
          );
          props.onInputFocusChange(writing);
        }}
      />
    );
  return (
    <Animated.View entering={FadeIn.duration(150)}>
      <PanelFrame detached={props.detached}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={count === null ? text : gt`${{ title: text }}. ${{ count }}`}
          accessibilityState={{ expanded: open }}
          onPress={toggle}
          className={cn(
            HEADER_HEIGHT,
            "flex-row items-center gap-2.5 px-3.5 py-2 active:opacity-70",
          )}
        >
          {open ? null : (
            <WaitFaces environmentId={environmentId} requests={ordered} bots={bots} fades />
          )}
          <AppText
            // Who needs the person, or went quiet, is not cut on a narrow screen.
            {...(open ? {} : { numberOfLines: line.urgent ? 2 : 1 })}
            className={cn(
              "min-w-0 flex-1 text-sm",
              line.urgent
                ? "font-yunoo-bold text-foreground"
                : "font-yunoo-medium text-foreground-muted",
            )}
          >
            {text}
          </AppText>
          {count === null || !open ? null : (
            <AppText className="shrink-0 text-xs tabular-nums text-foreground-muted">
              {count}
            </AppText>
          )}
          <SymbolView
            name={open ? "chevron.down" : "chevron.up"}
            size={12}
            tintColorClassName="accent-icon-subtle"
          />
        </Pressable>
        {open ? (
          <Animated.View style={contentHeight}>
            <ScrollView
              ref={scroll}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              bounces={false}
              contentContainerClassName="gap-1 pb-4"
              // The field to write in is at the end, and the keyboard has just taken the room.
              onLayout={() => {
                if (alone) scroll.current?.scrollToEnd({ animated: false });
              }}
              onContentSizeChange={() => {
                if (alone) scroll.current?.scrollToEnd({ animated: false });
              }}
            >
              {shown.map(row)}
              {others.length === 0 || alone ? null : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: allShown }}
                  onPress={() => setAllShown(!allShown)}
                  className="min-h-11 flex-row items-center gap-2.5 px-3.5 active:opacity-70"
                >
                  <WaitFaces environmentId={environmentId} requests={others} bots={bots} />
                  <AppText className="min-w-0 shrink text-sm text-foreground-muted">
                    {otherBotsLabel(others, m)}
                  </AppText>
                  <SymbolView
                    name={allShown ? "chevron.down" : "chevron.right"}
                    size={11}
                    tintColorClassName="accent-icon-subtle"
                  />
                </Pressable>
              )}
              {allShown ? others.map(row) : null}
            </ScrollView>
          </Animated.View>
        ) : null}
      </PanelFrame>
    </Animated.View>
  );
}

/** Small overlapping faces, one per bot; the text beside them names them. */
export function WaitFaces(props: {
  readonly environmentId: EnvironmentId;
  readonly requests: ReadonlyArray<OpenBotRequest>;
  readonly bots: ReadonlyArray<ShownBot>;
  /** A bot nothing more is expected from is faded. */
  readonly fades?: boolean;
}) {
  // In the order of the requests, each bot once.
  const shown = [...new Set(props.requests.map(({ message }) => message.toBotId))]
    .flatMap((id) => props.bots.find((bot) => bot.id === id) ?? [])
    .slice(0, MAX_FACES);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="shrink-0 flex-row"
    >
      {shown.map((bot, index) => (
        <View
          key={bot.id}
          className={cn(
            index > 0 && "-ml-1.5",
            props.fades &&
              !props.requests.some(
                (request) => request.message.toBotId === bot.id && isStillWaiting(request),
              ) &&
              "opacity-35",
          )}
        >
          <BotFace environmentId={props.environmentId} bot={bot} mood="idle" size={22} />
        </View>
      ))}
    </View>
  );
}

function RowLink(props: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={props.onPress}
      className="min-h-11 justify-center self-start active:opacity-70"
    >
      <AppText className="font-yunoo-medium text-sm text-foreground-muted underline">
        {props.label}
      </AppText>
    </Pressable>
  );
}

export function WaitRow(props: {
  /** Set in the new design, whose texts it draws. */
  readonly ChatText?: ComponentType<NdTextProps>;
  readonly request: OpenBotRequest;
  readonly environmentId: EnvironmentId;
  readonly bot: ShownBot | undefined;
  readonly workspaceRoot: string | null;
  readonly claimPress: () => boolean;
  readonly onWritingChange: (writing: boolean) => void;
}) {
  const { request, environmentId, bot } = props;
  const { message, reply, outcome } = request;
  const gt = useGT();
  const openThread = useOpenLinkedThread();
  const closeSheet = useCloseChatSheet();
  const { ChatText } = props;
  const inChatDesign = ChatText !== undefined;
  const [read, setRead] = useState(false);
  const name = bot?.name ?? message.toBotId;
  const latest = useThreadShell(
    showsBotSteps(request) && message.toThreadId !== null
      ? scopeThreadRef(environmentId, message.toThreadId)
      : null,
  )?.source.latestVisibleMessage;
  const text = botRequestText(request, latest, useMessages());
  const question = useBotQuestion(environmentId, request.questionId);
  const mayAnswer = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  // Its bot asks in its own task, and one that stopped left its work there.
  const taskId =
    request.needsYou !== null || (reply === null && !isStillWaiting(request))
      ? message.toThreadId
      : null;
  const link =
    taskId === null ? null : (
      <RowLink
        label={gt`Open ${{ name }}'s task`}
        onPress={() => {
          Keyboard.dismiss();
          closeSheet(() => openThread({ environmentId, threadId: taskId }));
        }}
      />
    );
  const asks = question !== null && question.threadId === message.toThreadId ? question : null;
  const says = asks === null && request.silentSince === null;
  const line = ChatText ? (
    <>
      <ChatText numberOfLines={1} weight="medium">
        {name}
      </ChatText>
      {says ? (
        <ChatText size="secondary" numberOfLines={read ? undefined : 2} className="text-nd-muted">
          {text}
        </ChatText>
      ) : null}
    </>
  ) : (
    <>
      <AppText numberOfLines={1} className="font-yunoo-bold text-sm text-foreground">
        {name}
      </AppText>
      {asks !== null || request.silentSince !== null ? null : (
        <AppText
          numberOfLines={read ? undefined : 2}
          className={cn(
            "text-sm",
            outcome === "answered" ? "text-foreground" : "text-foreground-muted",
          )}
        >
          {text}
        </AppText>
      )}
    </>
  );
  const faceSize = inChatDesign ? ND.headerFace : 32;
  return (
    <View
      className={cn(
        "flex-row items-start",
        inChatDesign ? "gap-3.5 px-5 py-2" : "gap-3 px-3.5 py-1.5",
      )}
    >
      {bot === undefined ? (
        <View style={{ width: faceSize, height: faceSize }} />
      ) : (
        <BotFace
          environmentId={environmentId}
          bot={bot}
          mood={botRequestFace(request)}
          size={faceSize}
        />
      )}
      <View className="min-w-0 flex-1">
        {reply === null ? (
          inChatDesign && link === null && message.toThreadId !== null ? (
            <Pressable
              accessibilityRole="link"
              accessibilityHint={gt`Open ${{ name }}'s task`}
              onPress={() => {
                const threadId = message.toThreadId;
                if (threadId !== null) closeSheet(() => openThread({ environmentId, threadId }));
              }}
              className="min-h-11 justify-center active:opacity-55"
            >
              {line}
            </Pressable>
          ) : (
            <View className={cn("justify-center", inChatDesign ? "min-h-11" : "min-h-8")}>
              {line}
            </View>
          )
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: read }}
            onPress={() => setRead(!read)}
            className="min-h-11 flex-row items-center gap-2 active:opacity-70"
          >
            <View className="min-w-0 flex-1">{line}</View>
            <SymbolView
              name={read ? "chevron.down" : "chevron.right"}
              size={11}
              tintColorClassName="accent-icon-subtle"
            />
          </Pressable>
        )}
        {reply !== null && read ? (
          <WaitReply message={reply} senderName={name} environmentId={environmentId} />
        ) : null}
        {asks !== null ? (
          <BotWaitQuestion
            key={asks.requestId}
            item={asks}
            environmentId={environmentId}
            name={name}
            workspaceRoot={props.workspaceRoot}
            mayAnswer={mayAnswer}
            claimPress={props.claimPress}
            onWritingChange={props.onWritingChange}
          />
        ) : request.silentSince !== null ? (
          <SilentActions
            message={message}
            silentSince={request.silentSince}
            environmentId={environmentId}
            name={name}
            claimPress={props.claimPress}
          />
        ) : null}
        {link}
      </View>
    </View>
  );
}

/** The full text a bot wrote, set apart from the person's own words, and what it links to. */
function WaitReply(props: {
  readonly message: BotMessage;
  readonly senderName: string;
  readonly environmentId: EnvironmentId;
}) {
  const { message, senderName, environmentId } = props;
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
  const openPullRequest = useOpenPullRequest();
  const openThread = useOpenLinkedThread();
  const closeSheet = useCloseChatSheet();
  const { pullRequestUrl, threadId } = message.links;
  return (
    <View className="gap-1 pt-1">
      <View className="border-l-2 border-border pl-3">
        <AppText className="pb-1 text-xs text-foreground-muted">
          {message.fromOwner === true
            ? gt`Written by you, in place of ${{ name: senderName }}`
            : gt`Written by ${{ name: senderName }}, not by you`}
        </AppText>
        <SelectableMarkdownText
          markdown={message.body}
          textStyle={styles.nativeTextStyle}
          preserveSoftBreaks
          onLinkPress={(href) => closeSheet(() => void openPullRequest(href))}
        />
      </View>
      <View className="flex-row flex-wrap gap-x-4">
        <RowLink
          label={gt`Open ${{ name: senderName }}'s task`}
          onPress={() =>
            closeSheet(() => openThread({ environmentId, threadId: message.fromThreadId }))
          }
        />
        {threadId === undefined || threadId === message.fromThreadId ? null : (
          <RowLink
            label={gt`Open linked thread`}
            onPress={() => closeSheet(() => openThread({ environmentId, threadId }))}
          />
        )}
        {pullRequestUrl === undefined ? null : (
          <RowLink
            label={gt`Pull request`}
            onPress={() => closeSheet(() => void openPullRequest(pullRequestUrl))}
          />
        )}
      </View>
    </View>
  );
}

/** A bot that gives no news: wake it, or go on without it. */
function SilentActions(props: {
  readonly message: BotMessage;
  readonly silentSince: string;
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly claimPress: () => boolean;
}) {
  const { message, silentSince, environmentId, name } = props;
  const gt = useGT();
  const m = useMessages();
  const now = useNowMinuteMs();
  const command = botMailEnvironment.handleSilentTask;
  const mayAct = useAtomValue(command.permissionAtom(environmentId));
  const handle = useAtomCommand(command, { reportFailure: false });
  const busy = useSilentActionBusy(message.id);
  const [failure, setFailure] = useState<ReturnType<typeof silentTaskFailure> | null>(null);
  const goOnHint = gt`${{ name }} is not stopped: a late reply will still arrive here`;

  const act = (input: BotSilentTaskInput, done: string) => {
    if (busy || !props.claimPress()) return;
    void runSilentAction(message.id, async () => {
      setFailure(null);
      const result = await handle({ environmentId, input });
      if (result._tag === "Success") AccessibilityInfo.announceForAccessibility(done);
      else if (!isAtomCommandInterrupted(result)) {
        setFailure(silentTaskFailure(result, input.action, name, m));
      }
    });
  };
  return (
    <View className="gap-1.5">
      <AppText className="text-sm tabular-nums text-foreground-muted">
        {botSilenceText(silentSince, now, m)}
      </AppText>
      {mayAct ? (
        <>
          <View className="flex-row flex-wrap items-center gap-2">
            <AnswerButton
              label={gt({ context: "verb, wakes a bot that stopped responding" })`Relaunch`}
              disabled={busy}
              onPress={() =>
                act(
                  { action: "relaunch", messageId: message.id, silentSince },
                  gt`Relaunching ${{ name }}`,
                )
              }
            />
            <AnswerButton
              label={gt`Continue without`}
              hint={goOnHint}
              quiet
              disabled={busy}
              onPress={() =>
                act(
                  {
                    action: "continue-without",
                    messageId: message.id,
                    silentSince,
                    text: gt`Continue without ${{ name }}`,
                  },
                  goOnHint,
                )
              }
            />
          </View>
          <AppText
            accessibilityElementsHidden
            importantForAccessibility="no"
            className="text-xs text-foreground-muted"
          >
            {goOnHint}
          </AppText>
        </>
      ) : null}
      {failure === null ? null : (
        <AppText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className={cn(
            "text-sm",
            failure.type === "error" ? "text-danger-foreground" : "text-foreground-muted",
          )}
        >
          {failure.description === undefined
            ? failure.title
            : `${failure.title}. ${failure.description}`}
        </AppText>
      )}
    </View>
  );
}
