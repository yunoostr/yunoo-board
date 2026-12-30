import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { isCitationOfThread } from "@yunoo/client-runtime/message-reply";
import {
  createMessageHeldAtom,
  quotePlace,
  type QuotePlace,
} from "@yunoo/client-runtime/state/cited-thread";
import type { ResponseContextRecord, ScopedThreadRef } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";
import { T, useGT } from "gt-react-native";
import { use } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { MessageTextPressContext } from "../../native/messageTextPress";
import { useEnvironmentBots } from "../../state/bot-directory";
import { useQuietThreadShell } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { environmentThreadDetails } from "../../state/threads";
import { requestThreadMessageJump } from "./threadMessageJump";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

const messageHeldAtom = createMessageHeldAtom(environmentThreadDetails);
const UNKNOWN_ATOM = Atom.make<boolean | null>(null);

function useQuotePlace(
  { citation }: ResponseContextRecord,
  threadRef: ScopedThreadRef | null,
  sourceKnown: boolean,
): QuotePlace {
  const ownThread = threadRef !== null && isCitationOfThread(citation, threadRef);
  const held = useAtomValue(
    threadRef === null
      ? UNKNOWN_ATOM
      : messageHeldAtom({
          environmentId: threadRef.environmentId,
          threadId: threadRef.threadId,
          messageId: citation.messageId,
        }),
  );
  // The list of threads is partial, so only the server can say that one was deleted.
  const lookup = useEnvironmentQuery(
    ownThread || held === true || sourceKnown || threadRef === null
      ? null
      : orchestrationEnvironment.threadLinkMetadata({
          environmentId: citation.environmentId,
          input: { threadIds: [citation.threadId] },
        }),
  );
  return quotePlace({
    held,
    ownThread,
    threadDeleted:
      lookup.isSuccess && lookup.data !== null && lookup.data[citation.threadId] === undefined,
  });
}

/**
 * The message a reply answers: who wrote it and how it starts. A tap goes to it. The words are the
 * reply's own copy, so they stay when the message is gone; it then says so and leads nowhere.
 */
export function MessageQuote(props: {
  readonly record: ResponseContextRecord;
  /** The thread that quotes it; null while this device cannot open its messages. */
  readonly threadRef: ScopedThreadRef | null;
  /** On your own bubble, whose colors differ from the screen's. */
  readonly inBubble?: boolean;
}) {
  const { record, threadRef } = props;
  const { citation } = record;
  const gt = useGT();
  const messagePress = use(MessageTextPressContext);
  const openLinkedThread = useOpenLinkedThread();
  const source = useQuietThreadShell(scopeThreadRef(citation.environmentId, citation.threadId));
  const place = useQuotePlace(record, threadRef, source !== null);
  const botId = record.role === "user" ? null : (source?.source.botId ?? null);
  const bots = useEnvironmentBots(botId === null ? null : citation.environmentId);
  const author =
    record.role === "user"
      ? gt({ context: "author of the user's own message" })`You`
      : botId === null
        ? "Yunoo"
        : // The line keeps its height while the bot's name is on its way.
          (bots.find((bot) => bot.id === botId)?.name ?? (bots.length > 0 ? "Yunoo" : "\u00a0"));
  const subagents = record.subagents?.map((subagent) => subagent.title).join(", ");
  const muted = props.inBubble ? "text-user-bubble-foreground-muted" : "text-foreground-muted";
  const canOpen = place !== "gone" && threadRef !== null;

  return (
    <Pressable
      accessible
      accessibilityRole={canOpen ? "link" : "text"}
      accessibilityLabel={
        canOpen ? gt`Go to the message this replies to: ${{ label: record.label }}` : undefined
      }
      disabled={!canOpen}
      onLongPress={messagePress?.onLongPress}
      onPress={() => {
        if (threadRef === null) return;
        const target = place === "here" ? threadRef : citation;
        requestThreadMessageJump(
          scopedThreadKey(target.environmentId, target.threadId),
          citation.messageId,
        );
        if (place === "here") return;
        openLinkedThread({
          environmentId: String(target.environmentId),
          threadId: String(target.threadId),
        });
      }}
      className={cn(
        "min-w-0 border-l-2 pl-2.5 active:opacity-60",
        props.inBubble ? "border-user-bubble-foreground/30" : "border-foreground/25",
      )}
    >
      <View className="min-w-0 flex-row gap-1.5">
        <Text
          numberOfLines={1}
          className={cn(
            "shrink-0 font-yunoo-medium text-xs",
            props.inBubble ? "text-user-bubble-foreground" : "text-foreground",
          )}
        >
          {author}
        </Text>
        {place === "here" && !subagents ? null : (
          <Text numberOfLines={1} className={cn("min-w-0 shrink text-xs", muted)}>
            {place === "gone" ? (
              <T>This message is no longer here</T>
            ) : place === "elsewhere" ? (
              <T>From another conversation</T>
            ) : (
              subagents
            )}
          </Text>
        )}
      </View>
      <Text numberOfLines={1} className={cn("text-xs", muted)}>
        {citation.text.replace(/\s+/g, " ")}
      </Text>
    </Pressable>
  );
}

/** The reply being written: what it answers, and the way out of it. */
export function ComposerReplyQuote(props: {
  readonly record: ResponseContextRecord;
  readonly threadRef: ScopedThreadRef | null;
  readonly disabled: boolean;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  return (
    <View className="flex-row items-center gap-1 pb-1 pl-4 pr-1.5 pt-2">
      <View className="min-w-0 flex-1">
        <MessageQuote record={props.record} threadRef={props.threadRef} />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Cancel reply`}
        accessibilityState={{ disabled: props.disabled }}
        disabled={props.disabled}
        onPress={props.onCancel}
        className="size-11 items-center justify-center active:opacity-60 disabled:opacity-40"
      >
        <SymbolView name="xmark" size={14} tintColorClassName="accent-foreground-muted" />
      </Pressable>
    </View>
  );
}
