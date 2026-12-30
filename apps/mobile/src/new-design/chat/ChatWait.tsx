import { botReplyCount, botWaitInOrder, makePressGuard } from "@yunoo/client-runtime/state/botWait";
import type { ScopedThreadRef } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { Pressable } from "react-native";

import {
  useWaitAnnouncement,
  useWaitRequests,
  useWaitTitle,
  WaitFaces,
  WaitRow,
} from "../../features/threads/BotWaitPanel";
import { useEnvironmentBots } from "../../state/bot-directory";
import { NdText } from "../NdText";
import { CHAT } from "./chatMetrics";
import { ChatSheet, ChatSheetTitle } from "./ChatSheet";

/** Tells when a thread starts or stops waiting for other bots. Draws nothing itself. */
export function ChatWaitWatch(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onChange: (waits: boolean) => void;
}) {
  const waits = useWaitRequests(props.threadRef).length > 0;
  const { onChange } = props;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the list needs to know before its rows render whether there is a line to place
  useLayoutEffect(() => onChange(waits), [waits, onChange]);
  return null;
}

/** Who this thread waits for, at the end of the conversation. A tap opens what was asked. */
export function ChatWaitLine(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onOpen: () => void;
}) {
  const { environmentId } = props.threadRef;
  const requests = useWaitRequests(props.threadRef);
  const m = useMessages();
  const bots = useEnvironmentBots(environmentId);
  const title = useWaitTitle(environmentId, requests);
  useWaitAnnouncement(props.threadRef, requests);
  if (requests.length === 0) return null;
  const urgent = requests.some(
    ({ needsYou, silentSince }) => needsYou !== null || silentSince !== null,
  );
  const count = botReplyCount(requests, m);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count === null ? title : `${title}. ${count}`}
      onPress={props.onOpen}
      className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-55"
      style={{ minHeight: CHAT.lastLine }}
    >
      <WaitFaces
        environmentId={environmentId}
        requests={botWaitInOrder(requests)}
        bots={bots}
        fades
      />
      <NdText
        size="secondary"
        // Who needs the person, or went quiet, is not cut on a narrow screen.
        numberOfLines={urgent ? 2 : 1}
        weight={urgent ? "medium" : "regular"}
        className={urgent ? "min-w-0 flex-1" : "min-w-0 flex-1 text-nd-muted"}
      >
        {title}
      </NdText>
    </Pressable>
  );
}

/** What this thread asked other bots, and what each one says. */
export function ChatWaitSheet(props: {
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot: string | null;
  readonly onClosed: () => void;
}) {
  const { environmentId } = props.threadRef;
  const gt = useGT();
  const bots = useEnvironmentBots(environmentId);
  const requests = botWaitInOrder(useWaitRequests(props.threadRef));
  const [writingTo, setWritingTo] = useState<string | null>(null);
  // What stood under the finger may have just moved: a press then is not for what took its place.
  const [pressGuard] = useState(makePressGuard);
  const layout = requests.map(({ message }) => message.id).join();
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- times when the rows moved on the screen, which only a commit tells
  useLayoutEffect(() => pressGuard.show(layout), [layout, pressGuard]);
  // While the person writes an answer, the keyboard leaves room for that row alone.
  const alone = writingTo !== null && requests.some(({ message }) => message.id === writingTo);
  return (
    <ChatSheet onClosed={props.onClosed}>
      <ChatSheetTitle title={gt`Requests to bots`} />
      {requests.length === 0 ? (
        <NdText size="secondary" className="px-5 pb-3 text-nd-muted">
          {gt`No more replies to wait for`}
        </NdText>
      ) : null}
      {requests.map((request) =>
        alone && request.message.id !== writingTo ? null : (
          <WaitRow
            ChatText={NdText}
            key={request.message.id}
            request={request}
            environmentId={environmentId}
            bot={bots.find((bot) => bot.id === request.message.toBotId)}
            workspaceRoot={props.workspaceRoot}
            claimPress={pressGuard.claim}
            onWritingChange={(writing) =>
              setWritingTo((current) =>
                writing ? request.message.id : current === request.message.id ? null : current,
              )
            }
          />
        ),
      )}
    </ChatSheet>
  );
}
