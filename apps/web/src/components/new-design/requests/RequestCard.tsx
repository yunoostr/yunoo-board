import { CheckIcon, XIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "~/lib/utils";
import { Button, type ButtonVariant } from "../../ui/button";
import { usePressGuard } from "./pressGuard";

/** What a request is about, in one frame: a line between its parts. */
export function RequestCard({ className, ...props }: React.ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "@container divide-y divide-nd-line overflow-hidden rounded-nd-panel border border-nd-line text-nd-body text-nd-text",
        className,
      )}
      data-slot="nd-request-card"
      {...props}
    />
  );
}

/** Where, on which machine, for whom: a name and its value a line. */
export function RequestFacts({ children }: { readonly children: React.ReactNode }) {
  return <dl className="px-3.5 py-2.25">{children}</dl>;
}

export function RequestFact({
  label,
  children,
}: {
  readonly label: React.ReactNode;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-3 py-0.75 @max-[470px]:grid-cols-[5rem_minmax(0,1fr)]">
      <dt className="text-nd-text-faint wrap-anywhere">{label}</dt>
      <dd className="min-w-0 select-text wrap-anywhere">{children}</dd>
    </div>
  );
}

/** A small line of the frame: who wrote what follows, or what comes next. */
export function RequestNote({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      className={cn("px-3.5 py-2 text-xs text-nd-text-faint wrap-anywhere", className)}
      {...props}
    />
  );
}

/** A text someone wrote, under its name and its author. */
export function RequestLetter({
  title,
  author,
  children,
}: {
  readonly title?: React.ReactNode;
  readonly author?: React.ReactNode;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5 px-3.5 py-3">
      {title === undefined && author === undefined ? null : (
        <p className="flex justify-between gap-3 text-xs text-nd-text-faint">
          <span className="min-w-0 wrap-anywhere">{title ?? author}</span>
          {title === undefined || author === undefined ? null : (
            <span className="shrink-0">{author}</span>
          )}
        </p>
      )}
      <div className="min-w-0 text-nd-body leading-5.25 select-text wrap-anywhere">{children}</div>
    </div>
  );
}

/** What there is to do about a request: a link or a word on the left, the answers on the right. */
export function RequestFooter({ className, ...props }: React.ComponentProps<"footer">) {
  return (
    <footer
      className={cn("mt-4 flex min-h-6.5 flex-wrap items-center gap-1.5", className)}
      {...props}
    />
  );
}

/** Pushes what follows to the right of a footer. */
export function RequestFooterSpace() {
  return <span className="min-w-0 flex-1" />;
}

export function RequestButton({
  variant = "outline",
  className,
  ...props
}: React.ComponentProps<typeof Button> & { readonly variant?: ButtonVariant }) {
  return (
    <Button
      size="xs"
      variant={variant}
      className={cn("h-(--nd-control-height) sm:h-(--nd-control-height)", className)}
      {...props}
    />
  );
}

/** A quiet link of a footer. */
export const REQUEST_LINK_CLASS =
  "inline-flex cursor-pointer items-center gap-1 rounded-nd-control text-nd-control text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-50 [&_svg]:size-3.5";

/**
 * The button that gives an answer. A double click, or a press that lands as the request opens or
 * as what it shows changes, was meant for something else and does nothing.
 */
export function AnswerButton({
  shown,
  onAnswer,
  ...props
}: Omit<React.ComponentProps<typeof RequestButton>, "onClick"> & {
  /** All that the answer is about, when it can change while the button is there. */
  readonly shown?: string | undefined;
  readonly onAnswer: () => void;
}) {
  const isMeant = usePressGuard(shown);
  return (
    <RequestButton
      {...props}
      onClick={(event) => {
        if (isMeant(event)) onAnswer();
      }}
    />
  );
}

/** What was decided of a request, in place of its buttons. */
export function RequestOutcome({
  refused = false,
  children,
}: {
  /** It was refused, stopped or put away. */
  readonly refused?: boolean;
  readonly children: React.ReactNode;
}) {
  const Icon = refused ? XIcon : CheckIcon;
  return (
    <p role="status" className="mt-4 flex items-start gap-2 text-nd-body text-nd-text-muted">
      <Icon aria-hidden className="mt-0.75 size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  );
}

/** What went wrong with an answer. The request stays, and so does what was typed. */
export function RequestError({ children }: { readonly children: string | null }) {
  return children === null ? null : (
    <p role="alert" className="mt-2.5 text-nd-body text-nd-removed wrap-anywhere">
      {children}
    </p>
  );
}
