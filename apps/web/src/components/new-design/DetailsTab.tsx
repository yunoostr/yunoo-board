import type { ContextWindowSnapshot } from "@yunoo/client-runtime/state/context-window";
import { useGT } from "gt-react";
import { ChevronDownIcon, GaugeIcon, ListChecksIcon } from "~/icons";
import { useId, useState, type ComponentProps, type ReactNode } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import type { TaskListPlan } from "@yunoo/client-runtime/state/thread-execution";

import { TaskSteps } from "../chat/ThreadDetailsTasks";
import { ContextWindowDetails, contextWindowFill } from "../chat/ThreadDetailsUsage";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "../chat/threadDetailsPanelStyles";
import { ScrollArea } from "../ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** The first tab of a thread's side panel. */
export function DetailsTab({ children, ...props }: ComponentProps<"div">) {
  return (
    <ScrollArea scrollFade className="min-h-0 flex-1">
      <div data-thread-details-panel="tab" className="[&_.font-medium]:font-normal" {...props}>
        {children}
      </div>
    </ScrollArea>
  );
}

/** Hides itself while none of its rows has anything to show. */
export function DetailsSection({
  id,
  title,
  end,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly end?: ReactNode;
  readonly children: ReactNode;
}) {
  const headingId = `thread-details-${id}-section`;
  return (
    <section
      aria-labelledby={headingId}
      data-details-section
      // What the card pads and separates block by block, this section does once.
      // `:not(:empty)` instead of `>*` makes WebKit restyle the page for each added icon.
      className="px-2 py-3 not-has-[[data-thread-details-block]>*,[data-details-rows]]:hidden [&_section]:p-0 [[data-details-section]:has([data-thread-details-block]>*,[data-details-rows])~&]:border-t [[data-details-section]:has([data-thread-details-block]>*,[data-details-rows])~&]:border-nd-line"
    >
      <div className="mb-1.5 flex min-w-0 items-baseline justify-between gap-2 px-2 text-nd-text-faint text-xs">
        <h3 id={headingId} className="shrink-0">
          {title}
        </h3>
        {end}
      </div>
      {children}
    </section>
  );
}

/** What a row says at its right edge. */
function RowEnd({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "ml-auto shrink-0 ps-2 font-normal text-nd-text-faint text-xs tabular-nums",
        className,
      )}
      {...props}
    />
  );
}

export function DetailsSteps({ plan }: { readonly plan: TaskListPlan }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const done = plan.steps.filter((step) => step.status === "completed").length;
  return (
    <>
      <ThreadDetailsControl
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        onClick={() => setExpanded((value) => !value)}
      >
        <ListChecksIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
        <span className={THREAD_DETAILS_PANEL_LABEL_CLASS}>{gt`Steps`}</span>
        <RowEnd>{gt`${{ done }} of ${{ total: plan.steps.length }}`}</RowEnd>
        <ChevronDownIcon
          aria-hidden
          className={cn("size-3 text-nd-text-faint", !expanded && "-rotate-90")}
        />
      </ThreadDetailsControl>
      {expanded ? (
        <ul id={listId} className="flex max-h-48 flex-col overflow-y-auto text-xs">
          <TaskSteps steps={plan.steps} />
        </ul>
      ) : null}
    </>
  );
}

/** How much of the model's memory this conversation fills. */
export function DetailsConversation({ usage }: { readonly usage: ContextWindowSnapshot }) {
  const gt = useGT();
  const { used, tone } = contextWindowFill(usage);
  const usedTokens = formatContextWindowTokens(usage.usedTokens, useFormattingLocale());
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            tabIndex={0}
            className="flex h-8 items-center gap-2.5 rounded-lg border border-transparent px-2.5 font-medium text-nd-body text-foreground/80 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
      >
        <GaugeIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
        <span className={THREAD_DETAILS_PANEL_LABEL_CLASS}>{gt({
          context: "how full the thread's context window is",
        })`Conversation`}</span>
        <RowEnd
          className={
            tone === "error"
              ? "text-error-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : undefined
          }
        >
          {used === null ? gt`${{ usedTokens }} tokens` : gt`${{ used }}% full`}
        </RowEnd>
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16}>
        <div className="flex flex-col gap-0.5">
          <ContextWindowDetails usage={usage} />
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
