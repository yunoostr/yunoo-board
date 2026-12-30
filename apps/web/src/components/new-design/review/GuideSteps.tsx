import { stopSubline } from "@yunoo/client-runtime/review-guide-tour";
import type { PullRequestReviewGuideStop } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, EyeIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ListRow } from "../ListRow";

/** The steps of a review guide, in the order they read. */
export function GuideSteps({
  stops,
  position,
  seen,
  progress,
  onSelect,
}: {
  readonly stops: ReadonlyArray<PullRequestReviewGuideStop>;
  readonly position: number;
  readonly seen: ReadonlySet<number>;
  /** How many were read. */
  readonly progress: string;
  readonly onSelect: (position: number) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <nav
      aria-label={gt`Review tour`}
      className="sticky top-0 flex flex-col gap-1 @min-[56rem]/guide:px-2 @min-[56rem]/guide:py-5"
    >
      <p className="px-2.5 pb-1 text-xs text-nd-text-muted tabular-nums @max-[56rem]/guide:hidden">
        {progress}
      </p>
      <ol className="flex flex-col gap-0.5">
        {stops.map((stop, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- a guide's steps never move, and their titles can repeat
          <li key={index}>
            <ListRow
              selected={position === index}
              aria-current={position === index ? "step" : undefined}
              onClick={() => onSelect(index)}
              icon={
                <span className="grid size-5 shrink-0 place-items-center rounded-nd-control border border-nd-line-selected text-2xs text-nd-text-muted tabular-nums [&>svg]:size-3">
                  {seen.has(index) ? (
                    <CheckIcon aria-label={gt`Step ${{ number: index + 1 }}, read`} />
                  ) : (
                    index + 1
                  )}
                </span>
              }
              label={stop.title}
              description={stopSubline(stop, messages)}
              end={
                stop.attention === null ? undefined : (
                  <EyeIcon
                    aria-label={gt`Look closely`}
                    className="size-3.5 text-warning-foreground"
                  />
                )
              }
            />
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** What only the reader can judge in a step. */
export function GuideAttention({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex gap-3 rounded-nd-item border border-nd-line-selected bg-nd-hover px-4 py-3">
      <EyeIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="font-medium">{title}</p>
        <div className="text-nd-text-muted">{children}</div>
      </div>
    </div>
  );
}
