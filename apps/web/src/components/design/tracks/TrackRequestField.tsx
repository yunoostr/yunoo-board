import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { EnvironmentRpcUnavailableError } from "@yunoo/client-runtime/rpc";
import type { DesignElements } from "@yunoo/client-runtime/state/design";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { CommandId, type EnvironmentId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ArrowUpIcon } from "lucide-react";
import { use } from "react";

import { BotFace } from "~/components/bots/BotFace";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { newMessageId, randomUUID } from "~/lib/utils";
import { useBotsOf } from "~/state/bots";
import { useThreadShell } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

import { DesignConversationContext } from "../designConversation";
import type { DesignInMessages } from "../messages/useDesignInMessages";
import { NO_REQUEST, type TrackRequest, trackMessage, useTrackRequests } from "./trackRequest";

const LONGEST_REQUEST = 4_000;
const isUnavailable = Schema.is(EnvironmentRpcUnavailableError);

/** Asks the bot of the thread about the tracks of a page, as to mix two of them. */
export function TrackRequestField({
  environmentId,
  pageId,
  messages,
  ids,
  elements,
}: {
  readonly environmentId: EnvironmentId;
  readonly pageId: string;
  readonly messages: DesignInMessages;
  /** The tracks, from left to right. */
  readonly ids: ReadonlyArray<string>;
  /** The ones the server has. */
  readonly elements: DesignElements;
}) {
  const gt = useGT();
  const { threadId, design } = messages;
  const key = `${environmentId}:${threadId}:${pageId}`;
  const { words, message, isSending } = useTrackRequests((all) => all[key]) ?? NO_REQUEST;
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const shell = useThreadShell({ environmentId, threadId });
  const { bots } = useBotsOf(environmentId);
  const bot = bots.find(({ id }) => id === shell?.source.botId);
  const isClosed = use(DesignConversationContext)?.canAsk === false;
  // Before its first message a thread has no bot: the request goes in the conversation.
  if (shell === null || bot === undefined || isClosed) return null;

  const keep = (next: TrackRequest) => useTrackRequests.setState({ [key]: next });
  const send = async () => {
    if (words.trim() === "" || isSending) return;
    const sent = message ?? {
      ...trackMessage(words, {
        title: gt`About these tracks, from left to right:`,
        ids,
        environmentId,
        design,
        elements,
      }),
      commandId: CommandId.make(randomUUID()),
      messageId: newMessageId(),
    };
    keep({ words, message: sent, isSending: true });
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        commandId: sent.commandId,
        message: {
          messageId: sent.messageId,
          role: "user",
          text: sent.text,
          attachments: [],
          context: { version: 1, records: sent.records },
        },
        runtimeMode: shell.runtimeMode,
        interactionMode: shell.interactionMode,
        // The bot may still be at the tracks.
        dispatchMode: "queue",
        resendUntilAnswered: true,
      },
    });
    if (result._tag === "Success") {
      keep(NO_REQUEST);
      toastManager.add(
        stackedThreadToast({ type: "success", title: gt`Sent to ${{ name: bot.name }}` }),
      );
      return;
    }
    const error = squashAtomCommandFailure(result);
    const isLost =
      isAtomCommandOutcomeUnknown(result) ||
      isAtomCommandInterrupted(result) ||
      isUnavailable(error);
    keep({ words, message: isLost ? sent : null, isSending: false });
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: isLost ? gt`The server has not answered` : gt`Your request was not sent`,
        description:
          (isLost ? null : thrownErrorMessage(error, m)) ?? gt`It is still here. Try again.`,
      }),
    );
  };

  return (
    <form
      className="popup-surface pointer-events-auto flex w-full max-w-lg items-end gap-2 rounded-xl p-1.5 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <span className="flex h-8 shrink-0 items-center ps-1">
        <BotFace environmentId={environmentId} bot={bot} size={22} />
      </span>
      <Textarea
        unstyled
        size="sm"
        rows={1}
        className="flex min-w-0 flex-1 self-center [&_textarea]:max-h-32 [&_textarea]:resize-none"
        maxLength={LONGEST_REQUEST}
        value={words}
        readOnly={isSending}
        aria-label={gt`Ask ${{ name: bot.name }} about these tracks`}
        placeholder={gt`The colors of the first with the shapes of the second…`}
        // Other words are another request.
        onChange={({ target }) => keep({ ...NO_REQUEST, words: target.value })}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void send();
        }}
      />
      <Button
        type="submit"
        size="icon-sm"
        disabled={words.trim() === "" || isSending}
        aria-label={gt`Send`}
      >
        {isSending ? <Spinner /> : <ArrowUpIcon />}
      </Button>
    </form>
  );
}
