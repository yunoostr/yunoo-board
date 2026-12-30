import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { Trash2Icon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { BotFace } from "~/components/bots/BotFace";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";

import type { DesignComment } from "@yunoo/client-runtime/state/design-comments";
import { PIN_CLASS } from "./DesignCommentPins";

/** Why the comments cannot be sent from this thread. */
export type CommentsBlocked = "not-started" | "no-bot";

export interface CommentRow {
  readonly comment: DesignComment;
  /** Null for an element that is no longer in the design. */
  readonly number: number | null;
  readonly place: string | null;
  readonly isSending: boolean;
}

export function DesignCommentsPanel({
  environmentId,
  rows,
  openId,
  bot,
  blocked,
  canSend,
  isSending,
  isUnanswered,
  onShow,
  onRemove,
  onSend,
  onRetry,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly rows: ReadonlyArray<CommentRow>;
  readonly openId: string | null;
  readonly bot: Bot | null;
  readonly blocked: CommentsBlocked | null;
  readonly canSend: boolean;
  readonly isSending: boolean;
  readonly isUnanswered: boolean;
  readonly onShow: (comment: DesignComment) => void;
  readonly onRemove: (id: string) => void;
  readonly onSend: () => void;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  return (
    <aside
      aria-label={gt`Comments`}
      className="flex h-1/2 min-h-0 shrink-0 flex-col border-border border-t bg-background @min-[40rem]/design:h-auto @min-[40rem]/design:w-65 @min-[40rem]/design:border-s @min-[40rem]/design:border-t-0"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-border border-b ps-4 pe-2">
        <h2 className="font-medium text-sm">
          <T>Comments</T>
        </h2>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Close the comments`}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {rows.length === 0 ? (
          <p className="p-2 text-muted-foreground text-sm">
            <T>
              Choose an element on the canvas and say what should change. You send all your comments
              at once.
            </T>
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {rows.map((row) => (
              <li key={row.comment.id}>
                <Row
                  row={row}
                  isOpen={row.comment.id === openId}
                  onShow={() => onShow(row.comment)}
                  onRemove={() => onRemove(row.comment.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-border border-t p-3">
        {isSending ? (
          isUnanswered ? (
            <Note>
              <T>
                The server has not answered. Your comments go again as soon as it is back, and
                arrive only once.
              </T>
            </Note>
          ) : null
        ) : blocked === null ? null : (
          <Note>
            {blocked === "no-bot"
              ? gt`Only a bot can open a design. Open a thread with a bot to send your comments.`
              : gt`Send a first message to a bot in this thread. Your comments can go after it.`}
          </Note>
        )}
        {isUnanswered ? (
          <Button size="sm" variant="outline" onClick={onRetry}>
            <T>Try again</T>
          </Button>
        ) : blocked !== null && !isSending ? null : (
          <Button size="sm" disabled={!canSend || isSending} onClick={onSend}>
            {isSending ? (
              <Spinner />
            ) : bot === null ? null : (
              <BotFace environmentId={environmentId} bot={bot} size={18} />
            )}
            <span className="truncate">
              {isSending ? gt`Sending…` : gt`Send to ${{ name: bot?.name ?? "" }}`}
            </span>
          </Button>
        )}
      </div>
    </aside>
  );
}

const Note = ({ children }: { readonly children: ReactNode }) => (
  <p role="status" className="text-muted-foreground text-xs">
    {children}
  </p>
);

function Row({
  row: { comment, number, place, isSending },
  isOpen,
  onShow,
  onRemove,
}: {
  readonly row: CommentRow;
  readonly isOpen: boolean;
  readonly onShow: () => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const text = (
    <span className="min-w-0 flex-1">
      <span className="line-clamp-2 text-muted-foreground text-xs">
        {place ?? gt`This element was deleted. Its comment stays here and is not sent.`}
      </span>
      <span className="line-clamp-6 whitespace-pre-wrap text-sm wrap-anywhere">{comment.text}</span>
    </span>
  );
  return (
    <div
      className={cn("flex items-start gap-1 rounded-lg pe-1", isOpen && "bg-accent")}
      aria-busy={isSending}
    >
      {number === null ? (
        <div className="flex min-w-0 flex-1 gap-2.5 p-2">{text}</div>
      ) : (
        <button
          type="button"
          disabled={isSending}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-lg p-2 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:hover:bg-transparent"
          onClick={onShow}
        >
          <span className={PIN_CLASS}>{number}</span>
          {text}
        </button>
      )}
      <Button
        size="icon-xs"
        variant="ghost-muted"
        className="mt-2"
        disabled={isSending}
        aria-label={number === null ? gt`Remove this comment` : gt`Remove comment ${{ number }}`}
        onClick={onRemove}
      >
        <Trash2Icon />
      </Button>
    </div>
  );
}
