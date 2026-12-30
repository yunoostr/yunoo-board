import { readAloudButtonAction } from "@yunoo/client-runtime/read-aloud";
import { MESSAGE_REACTIONS } from "@yunoo/client-runtime/state/message-reactions";
import type {
  BotId,
  EnvironmentId,
  MessageReactionKind,
  OrchestrationV2ProjectedTurnItem,
} from "@yunoo/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { Pressable, Share, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { linkablePrompt } from "../../features/prompt-links/linkablePrompt";
import { copyPromptLink } from "../../features/prompt-links/prompt-link-actions";
import { alertReadAloudError } from "../../features/read-aloud/ReadAloudButton";
import { readAloudController } from "../../features/read-aloud/playback";
import { useReadAloudSettings } from "../../features/read-aloud/useReadAloudSettings";
import type { ActionableMessage } from "../../features/threads/actionableMessage";
import { useForkFromReply } from "../../features/threads/useForkFromReply";
import { useMessageTimeFormatter } from "../../features/threads/useMessageTimeFormatter";
import { cn } from "../../lib/cn";
import { useBot } from "../../state/bot-directory";
import { ND } from "../metrics";
import { NdRow } from "../NdRow";
import { ChatSheet, ChatSheetGap, ChatSheetTitle } from "./ChatSheet";
import { useCloseChatSheet } from "./chatContext";

export interface ChatMessageSheetProps {
  readonly message: ActionableMessage;
  readonly environmentId: EnvironmentId | null;
  readonly botId: BotId | null;
  readonly onReply: (() => void) | null;
  /** This person's reactions to the message; null where it takes none. */
  readonly reactions: ReadonlySet<MessageReactionKind> | null;
  readonly onReact: (kind: MessageReactionKind) => void;
  readonly onSelectText: () => void;
  readonly onClosed: () => void;
}

/** What a long press on a message offers, whoever wrote it. */
export function ChatMessageSheet(props: ChatMessageSheetProps) {
  const [reacting, setReacting] = useState(false);
  return (
    <ChatSheet onClosed={props.onClosed}>
      {reacting && props.reactions !== null ? (
        <Reactions {...props} own={props.reactions} onBack={() => setReacting(false)} />
      ) : (
        <Actions {...props} onOpenReactions={() => setReacting(true)} />
      )}
    </ChatSheet>
  );
}

function Actions(props: ChatMessageSheetProps & { readonly onOpenReactions: () => void }) {
  const { message, environmentId } = props;
  const { copy, more, projectedItem } = message;
  const gt = useGT();
  const close = useCloseChatSheet();
  const formatTime = useMessageTimeFormatter();
  const promptLink = message.role === "user" && more ? linkablePrompt(more.text) : null;
  return (
    <>
      {message.role === "user" || props.botId === null || environmentId === null ? (
        <ChatSheetTitle
          title={
            message.role === "user"
              ? gt({ context: "author of the user's own message" })`You`
              : "Yunoo"
          }
          {...(more ? { trailing: formatTime(more.at) } : {})}
        />
      ) : (
        <BotTitle
          environmentId={environmentId}
          botId={props.botId}
          {...(more ? { trailing: formatTime(more.at) } : {})}
        />
      )}
      {props.onReply ? (
        <NdRow
          icon="arrowshape.turn.up.left"
          title={gt({ context: "verb, answer this message" })`Reply`}
          onPress={() => close(props.onReply ?? undefined)}
        />
      ) : null}
      {copy ? (
        <NdRow
          icon="doc.on.doc"
          title={gt({ context: "verb" })`Copy`}
          onPress={() => {
            close();
            copy().catch(() => Dialog.alert(gt`Could not copy`, gt`Try again.`));
          }}
        />
      ) : null}
      {props.reactions === null ? null : (
        <NdRow
          icon="face.smiling"
          title={gt({ context: "verb, add an emoji to this message" })`React`}
          onPress={props.onOpenReactions}
        />
      )}
      {copy ? (
        <NdRow
          icon={more?.quotable ? "text.quote" : "character.cursor.ibeam"}
          title={more?.quotable ? gt`Quote a passage` : gt`Select text`}
          onPress={() => close(props.onSelectText)}
        />
      ) : null}
      {more && more.readAloudId !== null && copy ? (
        <ReadAloudRow id={more.readAloudId} text={more.text} />
      ) : null}
      {(message.role === "assistant" && copy && more) || promptLink !== null ? (
        <ChatSheetGap />
      ) : null}
      {message.role === "assistant" && copy && more ? (
        <NdRow
          icon="square.and.arrow.up"
          title={gt({ context: "verb, sends this message to another app" })`Share`}
          onPress={() =>
            close(() => {
              Share.share({ message: more.text }).catch((cause: unknown) =>
                console.error("Failed to share response.", cause),
              );
            })
          }
        />
      ) : null}
      {more && more.forkTitle !== null && projectedItem && environmentId !== null ? (
        <ForkRow
          environmentId={environmentId}
          projectedItem={projectedItem}
          sourceTitle={more.forkTitle}
        />
      ) : null}
      {promptLink === null ? null : (
        <NdRow
          icon="link"
          title={gt`Copy prompt link`}
          onPress={() => {
            close();
            void copyPromptLink(promptLink);
          }}
        />
      )}
    </>
  );
}

function BotTitle(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly trailing?: string;
}) {
  const bot = useBot(props.environmentId, props.botId);
  return (
    <ChatSheetTitle
      title={bot?.bot.name ?? "Yunoo"}
      {...(props.trailing === undefined ? {} : { trailing: props.trailing })}
    />
  );
}

function ReadAloudRow(props: { readonly id: string; readonly text: string }) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const settings = useReadAloudSettings();
  const state = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );
  if (settings.provider === "off") return null;
  const action = readAloudButtonAction(state, props.id);
  return (
    <NdRow
      icon="speaker.wave.2"
      title={
        action === "cancel"
          ? gt`Cancel speech generation`
          : action === "stop"
            ? gt`Stop reading`
            : action === "resume"
              ? gt`Resume reading`
              : gt`Read aloud`
      }
      onPress={() => {
        close();
        void readAloudController
          .toggle(props.id, props.text, settings)
          .then(() => alertReadAloudError(props.id, gt`Could not read aloud`));
      }}
    />
  );
}

function ForkRow(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly sourceTitle: string;
}) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const { fork } = useForkFromReply(props);
  if (fork === null) return null;
  return (
    <NdRow
      icon="arrow.triangle.branch"
      title={gt`Fork from this response`}
      // After the sheet is gone, so a second press on the way out does not make a second thread.
      onPress={() => close(fork)}
    />
  );
}

function Reactions(
  props: ChatMessageSheetProps & {
    readonly own: ReadonlySet<MessageReactionKind>;
    readonly onBack: () => void;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const close = useCloseChatSheet();
  return (
    <>
      <ChatSheetTitle
        title={gt({ context: "verb, add an emoji to this message" })`React`}
        onBack={props.onBack}
      />
      <View
        accessibilityRole="toolbar"
        accessibilityLabel={gt`React to this message`}
        className="flex-row flex-wrap gap-1 px-4 pt-1"
      >
        {MESSAGE_REACTIONS.map(({ kind, emoji, label }) => (
          <Pressable
            key={kind}
            accessibilityRole="button"
            accessibilityLabel={m(label)}
            accessibilityState={{ selected: props.own.has(kind) }}
            className={cn(
              "items-center justify-center rounded-full active:opacity-55",
              props.own.has(kind) && "bg-nd-fill",
            )}
            style={{ width: ND.button, height: ND.button }}
            onPress={() => {
              close();
              void Haptics.selectionAsync();
              props.onReact(kind);
            }}
          >
            <AppText allowFontScaling={false} className="text-3xl">
              {emoji}
            </AppText>
          </Pressable>
        ))}
      </View>
    </>
  );
}
