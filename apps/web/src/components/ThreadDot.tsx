import {
  resolveThreadDot,
  type ThreadDot as Dot,
  type ThreadDotInput,
  type ThreadDotState,
  threadDotLabel,
} from "@yunoo/client-runtime/state/thread-dot";
import { useMessages } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

const DOT_COLOR: Record<Dot, string> = {
  queued: "text-thread-dot-idle",
  working: "text-thread-dot-working",
  review: "text-thread-dot-review",
  done: "text-thread-dot-done",
  input: "text-thread-dot-input",
  failed: "text-thread-dot-failed",
  stopped: "text-thread-dot-idle",
  replied: "text-thread-dot-idle",
};

const ring = <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.6" />;
/** A full disc with a mark cut into it. */
const disc = (d: string, strokeWidth = 1.75, end?: ReactNode) => (
  <>
    <circle cx="8" cy="8" r="7" fill="currentColor" />
    <g
      className="stroke-thread-dot-mark"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
      {end}
    </g>
  </>
);

/**
 * The Issues page's circles (`YunooIssueStatusIcon`), with three more for what only a thread can
 * be. Each state has its own shape: the color never tells two apart.
 */
const DOT_SHAPE: Record<Dot, ReactNode> = {
  // Eight even dashes, the last one meeting the first.
  queued: (
    <circle
      cx="8"
      cy="8"
      r="6.2"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeDasharray="2.6 2.27"
      strokeDashoffset="1.3"
    />
  ),
  replied: ring,
  working: (
    <>
      {ring}
      <path d="M8 4.2a3.8 3.8 0 0 1 0 7.6Z" fill="currentColor" />
    </>
  ),
  review: (
    <>
      {ring}
      <path d="M8 8V4.2A3.8 3.8 0 1 1 4.2 8Z" fill="currentColor" />
    </>
  ),
  done: disc("m4.9 8.3 2.1 2.1 4.1-4.5"),
  failed: disc("m5.6 5.6 4.8 4.8m0-4.8-4.8 4.8"),
  stopped: disc("M4.9 8h6.2", 2),
  input: disc(
    "M6 6.2a2 2 0 1 1 3 1.75c-.7.4-1 .75-1 1.35",
    1.7,
    <path d="M8 11.8h.01" strokeWidth="2.1" />,
  ),
};

/** A thread's state as a dot. Its name is for screen readers; a row adds it to its own tooltip. */
export function ThreadDot(props: { readonly state: ThreadDotState; readonly label: string }) {
  const { dot, connection } = props.state;
  return (
    <svg
      role="img"
      aria-label={props.label}
      data-thread-dot={dot}
      viewBox="0 0 16 16"
      fill="none"
      className={cn("size-3.5 shrink-0", DOT_COLOR[dot], connection !== null && "opacity-50")}
    >
      {DOT_SHAPE[dot]}
    </svg>
  );
}

/** A dot that names itself on hover, for a row whose own tooltip does not. */
export function ThreadDotWithTooltip(props: {
  readonly state: ThreadDotState;
  readonly label: string;
  readonly className?: string | undefined;
}) {
  return (
    <SharedTooltipTrigger
      render={<span className={cn("inline-flex shrink-0", props.className)} />}
      side="top"
      label={props.label}
    >
      <ThreadDot state={props.state} label={props.label} />
    </SharedTooltipTrigger>
  );
}

/** A thread's dot and its name in the language on screen. */
export function useThreadDot(thread: ThreadDotInput): {
  readonly state: ThreadDotState;
  readonly label: string;
} {
  const resolve = useMessages();
  const state = resolveThreadDot(thread);
  return { state, label: threadDotLabel(state, resolve) };
}
