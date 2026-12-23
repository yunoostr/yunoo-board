import { useAtomValue } from "@effect/atom-react";
import type { Bot, EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react";
import { SendHorizontalIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { newMessageId } from "~/lib/utils";
import { useThreadShell, useThreadVisibleTurnItems } from "~/state/entities";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { StillBotAvatar } from "../bots/BotAvatar";
import ChatMarkdown from "../ChatMarkdown";
import { ChildApproval } from "../chat/ChildThreadApprovals";
import { Button } from "../ui/button";
import { InputGroup, InputGroupInput } from "../ui/input-group";

/** The line that asks the bot for a change, which the window's Send button submits too. */
export const SKILL_CHAT_FORM = "skill-chat";

/**
 * A bot's thread as a short conversation: its messages beside its face, the user's in bubbles, and
 * the approvals it waits on. The thread itself is the real one; only what shows is less. With
 * `reply`, a line to ask the bot for a change; a trial shows its result and approvals only.
 */
export function SimpleThread(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly bot: Bot | undefined;
  readonly reply: boolean;
  /** Runs before a message goes, as the bot's turn starts with it. */
  readonly beforeSend?: () => Promise<void>;
}) {
  const gt = useGT();
  const items = useThreadVisibleTurnItems(props.threadRef);
  const shell = useThreadShell(props.threadRef);
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(props.threadRef));
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [draft, setDraft] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const messages = items
    .map((entry) => entry.item)
    .filter(
      (item) => item.type === "assistant_message" || (props.reply && item.type === "user_message"),
    );
  const last = messages.at(-1);
  // Grows as messages come and as the last one streams.
  const tail = `${messages.length}:${last?.type === "assistant_message" ? last.text.length : 0}`;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps the newest message in view as the bot writes
  useEffect(() => {
    if (tail !== "") end.current?.scrollIntoView({ block: "end" });
  }, [tail]);
  const send = async () => {
    const text = draft.trim();
    if (text === "" || shell === null) return;
    setDraft("");
    await props.beforeSend?.();
    await startTurn({
      environmentId: props.environmentId,
      input: {
        threadId: props.threadRef.threadId,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        modelSelection: shell.modelSelection,
        runtimeMode: shell.runtimeMode,
        interactionMode: shell.interactionMode,
        createdAt: new Date().toISOString(),
      },
    });
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pb-4">
        {messages.map((item) =>
          item.type === "user_message" ? (
            <div
              key={item.id}
              className="ms-16 self-end rounded-2xl bg-muted px-4 py-3 text-sm whitespace-pre-wrap"
            >
              {item.text}
            </div>
          ) : item.type === "assistant_message" ? (
            <div key={item.id} className="flex items-start gap-3">
              {props.bot === undefined ? null : (
                <StillBotAvatar environmentId={props.environmentId} bot={props.bot} size={28} />
              )}
              <div className="min-w-0 flex-1 text-sm">
                <ChatMarkdown text={item.text} cwd={undefined} />
              </div>
            </div>
          ) : null,
        )}
        {(pending?.approvals ?? []).map((approval) => (
          <ChildApproval
            key={approval.requestId}
            entry={{ thread: props.threadRef, title: props.bot?.name ?? "", approval }}
          />
        ))}
        <div ref={end} />
      </div>
      {props.reply ? (
        <form
          id={SKILL_CHAT_FORM}
          className="pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <InputGroup variant="filled" size="xl">
            <InputGroupInput
              value={draft}
              aria-label={gt`Ask for a change`}
              placeholder={gt`Ask ${{ name: props.bot?.name ?? "" }} for a change`}
              onChange={(event) => setDraft(event.currentTarget.value)}
            />
            <Button
              type="submit"
              size="icon-sm"
              variant="ghost"
              className="me-1"
              disabled={draft.trim() === ""}
              aria-label={gt`Send`}
            >
              <SendHorizontalIcon />
            </Button>
          </InputGroup>
        </form>
      ) : messages.length === 0 && (pending?.approvals ?? []).length === 0 ? (
        <p role="status" className="m-auto text-sm text-muted-foreground">
          <T>
            <Var>{props.bot?.name ?? ""}</Var> is trying it.
          </T>
        </p>
      ) : null}
    </div>
  );
}
