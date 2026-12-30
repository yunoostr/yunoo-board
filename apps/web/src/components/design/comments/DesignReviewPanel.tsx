import type { DesignCommentRow, EnvironmentId } from "@yunoo/contracts";
import { part, plural, T, useGT } from "gt-react";
import { BotIcon, CheckIcon, MessageSquareTextIcon, Undo2Icon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { BotFace } from "~/components/bots/BotFace";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";
import { useBotsOf } from "~/state/bots";
import { useThreadShell } from "~/state/entities";

import { DesignElementPicture } from "./DesignElementPicture";
import { PIN_CLASS } from "./DesignCommentPins";
import { type DesignReview, reviewKey } from "./useDesignReview";

/** The bot's answer under each comment, what it looked like, and a way back. */
export function DesignReviewPanel({
  environmentId,
  review,
  placeText,
  blocked,
  onShow,
}: {
  readonly environmentId: EnvironmentId;
  readonly review: DesignReview;
  readonly placeText: (elementId: string) => string;
  /** Why nothing can be changed from here, in words. */
  readonly blocked: string | null;
  readonly onShow: (elementId: string) => void;
}) {
  const gt = useGT();
  const { rows, present, work, failure } = review;
  const changed = rows.filter(({ state }) => state !== "none" && state !== "undone").length;
  const standing = rows.filter(({ state }) => state === "made");
  return (
    <aside
      aria-label={gt`Answers to your comments`}
      className="flex h-1/2 min-h-0 shrink-0 flex-col border-border border-t bg-background @min-[40rem]/design:h-auto @min-[40rem]/design:w-65 @min-[40rem]/design:border-s @min-[40rem]/design:border-t-0"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-border border-b ps-4 pe-2">
        <h2 className="font-medium text-sm tabular-nums">
          {changed === 0
            ? gt`Nothing changed`
            : gt`${plural({ count: changed }, { one: part`${{ count: changed }} change`, other: part`${{ count: changed }} changes` })}`}
        </h2>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Close the answers`}
          onClick={review.close}
        >
          <XIcon />
        </Button>
      </div>
      <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2">
        {rows.map((row) => {
          const key = reviewKey(row);
          const isOpen = key === review.openKey;
          return (
            <li key={key}>
              <Row
                row={row}
                environmentId={environmentId}
                place={present.has(row.elementId) ? placeText(row.elementId) : null}
                isOpen={isOpen}
                isLeft={review.left.has(key)}
                onToggle={() => {
                  review.setOpenKey(isOpen ? null : key);
                  if (!isOpen) onShow(row.elementId);
                }}
              >
                {row.state !== "made" ? null : <Compared review={review} id={row.elementId} />}
                {row.state !== "made" || blocked !== null ? null : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={work !== null}
                    onClick={() => void review.undo([row])}
                  >
                    {work === "undo" ? <Spinner /> : <Undo2Icon />}
                    <T>Undo this change</T>
                  </Button>
                )}
              </Row>
            </li>
          );
        })}
      </ul>
      <div className="flex shrink-0 flex-col gap-2 border-border border-t p-3">
        {failure === null ? null : (
          <p role="alert" className="text-xs">
            {failure === "refused"
              ? gt`The server refused this change.`
              : gt`The server did not answer. Look at the design to see whether it changed.`}
          </p>
        )}
        {blocked !== null ? (
          <p className="text-muted-foreground text-xs">{blocked}</p>
        ) : (
          <div className="flex gap-2">
            {standing.length === 0 ? null : (
              <Button
                size="sm"
                variant="outline"
                className="flex-1"
                disabled={work !== null}
                onClick={() => void review.undo(rows)}
              >
                <T>Undo all</T>
              </Button>
            )}
            <Button
              size="sm"
              className="flex-1"
              disabled={work !== null}
              onClick={() => void review.keepAll()}
            >
              {work === "keep" ? <Spinner /> : null}
              {standing.length === 0
                ? gt({ context: "ends the review of a bot's changes" })`Done`
                : gt`Keep all`}
            </Button>
          </div>
        )}
      </div>
    </aside>
  );
}

function Compared({ review, id }: { readonly review: DesignReview; readonly id: string }) {
  const past = review.openRowPast;
  if (review.isOpenRowPastLost) {
    return (
      <p className="text-muted-foreground text-xs">
        <T>The drawing before could not be opened.</T>
      </p>
    );
  }
  return (
    <>
      <figure className="flex w-full flex-col gap-1">
        {past === null ? (
          // As high as the picture that comes in its place.
          <div className="flex h-26 items-center justify-center">
            <Spinner />
          </div>
        ) : (
          <DesignElementPicture source={review.source} elements={past.elements} id={id} />
        )}
        <figcaption className="text-muted-foreground text-xs">
          <T context="the drawing as it was, beside the one after">Before</T>
        </figcaption>
      </figure>
      <figure className="flex w-full flex-col gap-1">
        <DesignElementPicture source={review.source} elements={review.present} id={id} />
        <figcaption className="text-muted-foreground text-xs">
          <T context="the drawing as it is now, beside the one before">After</T>
        </figcaption>
      </figure>
    </>
  );
}

function Row({
  row,
  environmentId,
  place,
  isOpen,
  isLeft,
  onToggle,
  children,
}: {
  readonly row: DesignCommentRow;
  readonly environmentId: EnvironmentId;
  /** Null for an element that is no longer in the design. */
  readonly place: string | null;
  readonly isOpen: boolean;
  readonly isLeft: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { threadId, answer, comments, state } = row;
  const { bots } = useBotsOf(environmentId);
  const bot = bots.find(({ id }) => id === row.botId) ?? null;
  const name = bot?.name ?? gt`A deleted bot`;
  const shell = useThreadShell({ environmentId, threadId });
  const isAtWork = shell?.runtime != null && shell.runtime.activeRunId !== null;
  const note =
    state === "undone"
      ? gt`Undone. The element is as it was before.`
      : state === "lost"
        ? gt`This change is too old to be undone.`
        : isLeft
          ? gt`This element, or something around it, was changed since. Undoing would lose that, so nothing was undone.`
          : null;
  return (
    <div className={cn("flex flex-col rounded-lg", isOpen ? "bg-accent" : "hover:bg-accent")}>
      <button
        type="button"
        aria-expanded={isOpen}
        className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg p-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={onToggle}
      >
        <ReviewMark state={state} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="line-clamp-2 text-muted-foreground text-xs">
            {place ?? gt`This element was deleted.`}
          </span>
          <span
            className={cn("whitespace-pre-wrap text-sm wrap-anywhere", !isOpen && "line-clamp-3")}
          >
            {comments.join("\n")}
          </span>
          <span className="mt-1 flex items-start gap-2">
            {bot === null ? (
              <BotIcon className="size-5 shrink-0 text-muted-foreground" />
            ) : (
              <BotFace environmentId={environmentId} bot={bot} size={20} />
            )}
            <span className="sr-only">{name}</span>
            <span
              className={cn(
                "min-w-0 flex-1 whitespace-pre-wrap text-sm wrap-anywhere",
                answer === null && "text-muted-foreground",
                !isOpen && "line-clamp-4",
              )}
            >
              {answer ??
                (isAtWork
                  ? gt`${{ name }} has not answered yet.`
                  : gt`No answer to this comment. The conversation may say more.`)}
            </span>
          </span>
        </span>
      </button>
      {note === null ? null : (
        <p role="status" className="pe-2 pb-2 ps-10.5 text-muted-foreground text-xs">
          {note}
        </p>
      )}
      {!isOpen ? null : (
        <div className="flex flex-col items-start gap-2 pt-1 pe-2 pb-2 ps-10.5 empty:hidden">
          {children}
        </div>
      )}
    </div>
  );
}

/** What became of a comment, as on its pin. */
function ReviewMark({ state }: { readonly state: string }) {
  const [Icon, look] =
    state === "none"
      ? [MessageSquareTextIcon, "bg-muted text-muted-foreground"]
      : state === "undone"
        ? [Undo2Icon, "bg-muted text-muted-foreground"]
        : [CheckIcon, REVIEWED_CLASS];
  return (
    <span aria-hidden className={cn(PIN_CLASS, look)}>
      <Icon className="size-3.5" />
    </span>
  );
}

export const REVIEWED_CLASS = "bg-success text-white";

/** The whole drawing, before or after, where the tools are otherwise. */
export function DesignReviewToggle({ review }: { readonly review: DesignReview }) {
  const gt = useGT();
  const isLoading = review.wantsBefore && review.past === null && !review.isPastLost;
  return (
    <div className="flex flex-col items-center gap-2">
      {review.isPastLost ? (
        <p role="alert" className="popup-surface rounded-xl px-3 py-2 text-center text-xs">
          <T>The drawing before could not be opened.</T>
        </p>
      ) : null}
      <div className="popup-surface pointer-events-auto rounded-xl p-1">
        <ToggleGroup
          aria-label={gt`Drawing before and after the changes`}
          value={[review.wantsBefore ? "before" : "after"]}
          onValueChange={([next]) => {
            if (next !== undefined) review.showBefore(next === "before");
          }}
        >
          <Toggle value="before" aria-busy={isLoading} className="min-w-20">
            {isLoading ? <Spinner className="size-3.5" /> : null}
            <T context="the drawing as it was, beside the one after">Before</T>
          </Toggle>
          <Toggle value="after" className="min-w-20">
            <T context="the drawing as it is now, beside the one before">After</T>
          </Toggle>
        </ToggleGroup>
      </div>
    </div>
  );
}
