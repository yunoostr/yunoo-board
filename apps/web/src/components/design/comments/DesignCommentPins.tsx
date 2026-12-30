import { type DesignComment, LONGEST_COMMENT } from "@yunoo/client-runtime/state/design-comments";
import { T, useGT } from "gt-react";
import { type RefObject, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup } from "~/components/ui/popover";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";

import { pointOfShare } from "../designGeometry";
import { DesignOutlines, zoomed } from "../DesignSelection";
import { type DesignTree, outlinePlace } from "../designTree";
import type { DesignPoint } from "../designView";

/** The comment whose bubble is open. */
export interface OpenComment extends DesignComment {
  /** As it was: empty for a new one. */
  readonly before: string;
}

/** A round pin whose point is its lower left corner. */
export const PIN_CLASS =
  "flex size-6 shrink-0 items-center justify-center rounded-full rounded-es-none bg-primary font-medium text-2xs text-primary-foreground tabular-nums";

/** The comments of the page that is shown, on the canvas's layer of screen pixels. */
export function DesignCommentPins({
  tree,
  comments,
  numberOf,
  open,
  isSending,
  canvas,
  onOpen,
  onType,
  onClose,
}: {
  readonly tree: DesignTree;
  /** With the new one that is being written. */
  readonly comments: ReadonlyArray<DesignComment>;
  readonly numberOf: (id: string) => number;
  readonly open: OpenComment | null;
  readonly isSending: (id: string) => boolean;
  readonly canvas: RefObject<HTMLDivElement | null>;
  readonly onOpen: (comment: DesignComment) => void;
  readonly onType: (text: string) => void;
  readonly onClose: (isKept: boolean) => void;
}) {
  const gt = useGT();
  const [pin, setPin] = useState<HTMLButtonElement | null>(null);
  const node = open === null ? undefined : tree.nodes.get(open.elementId);
  return (
    <>
      {node === undefined ? null : (
        <DesignOutlines places={[[node.element.id, outlinePlace(tree, node)]]} />
      )}
      {comments.map((comment) => {
        const at = pinPlace(tree, comment);
        if (at === null) return null;
        const isOpen = comment.id === open?.id;
        const number = numberOf(comment.id);
        return (
          <button
            key={comment.id}
            ref={isOpen ? setPin : undefined}
            type="button"
            data-design-control
            data-design-comment={comment.elementId}
            disabled={isSending(comment.id)}
            aria-label={gt`Comment ${{ number }}`}
            aria-expanded={isOpen}
            className={cn(
              PIN_CLASS,
              "absolute cursor-pointer border-2 border-white shadow-sm outline-none after:absolute after:-inset-2 focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-inset disabled:cursor-default pointer-fine:after:hidden",
              isOpen && "z-10",
            )}
            style={{ left: zoomed(at.x), bottom: zoomed(-at.y) }}
            onClick={() => onOpen(comment)}
          >
            {number}
          </button>
        );
      })}
      <Popover
        open={open !== null}
        onOpenChange={(next, { reason, event }) => {
          if (next) return;
          // A press on the canvas is the canvas's: it may comment on another element.
          const isOnCanvas =
            event.target instanceof Node && canvas.current?.contains(event.target) === true;
          if (reason === "outside-press" && isOnCanvas) return;
          onClose(reason !== "escape-key");
        }}
      >
        {open === null ? null : (
          <CommentBubble
            key={open.id}
            open={open}
            // Deleted meanwhile, it leaves the words that were being written.
            isGone={node === undefined}
            anchor={node === undefined || pin === null ? canvas : pin}
            canvas={canvas}
            onType={onType}
            onClose={onClose}
          />
        )}
      </Popover>
    </>
  );
}

function CommentBubble({
  open,
  isGone,
  anchor,
  canvas,
  onType,
  onClose,
}: {
  readonly open: OpenComment;
  readonly isGone: boolean;
  readonly anchor: HTMLElement | RefObject<HTMLDivElement | null>;
  readonly canvas: RefObject<HTMLDivElement | null>;
  readonly onType: (text: string) => void;
  readonly onClose: (isKept: boolean) => void;
}) {
  const gt = useGT();
  const field = useRef<HTMLTextAreaElement>(null);
  const isNew = open.before === "";
  const isEmpty = open.text.trim() === "";
  return (
    <PopoverPopup
      anchor={anchor}
      side="top"
      sideOffset={8}
      width="sm"
      initialFocus={field}
      finalFocus={canvas}
      aria-label={gt({ context: "a note left on a drawing" })`Comment`}
    >
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!isEmpty) onClose(true);
        }}
      >
        <Textarea
          ref={field}
          size="sm"
          rows={2}
          // Its height follows the words.
          className="[&_textarea]:resize-none"
          maxLength={LONGEST_COMMENT}
          value={open.text}
          aria-label={gt({ context: "a note left on a drawing" })`Comment`}
          placeholder={gt`What should change?`}
          onChange={(event) => onType(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!isEmpty) onClose(true);
          }}
        />
        {isGone ? (
          <p className="text-muted-foreground text-xs">
            <T>This element was deleted.</T>
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost-muted" onClick={() => onClose(false)}>
            <T>Cancel</T>
          </Button>
          <Button size="sm" type="submit" disabled={isEmpty}>
            {isNew ? gt({ context: "button, leaves a comment" })`Comment` : gt`Save`}
          </Button>
        </div>
      </form>
    </PopoverPopup>
  );
}

function pinPlace(tree: DesignTree, { elementId, at }: DesignComment): DesignPoint | null {
  const node = tree.nodes.get(elementId);
  return node === undefined ? null : pointOfShare(outlinePlace(tree, node), at);
}
