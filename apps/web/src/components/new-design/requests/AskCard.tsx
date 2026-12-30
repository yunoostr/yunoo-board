import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { BotFace } from "../../bots/BotFace";
import { Button } from "../../ui/button";
import { RequestNote } from "./RequestCard";
import { useClipped } from "./useClipped";

/** The strip of answers under what a card asks: it never scrolls away. */
export const ASK_FOOTER_CLASS = "mt-0 min-h-11.5 border-t border-nd-line px-3.5 py-2.5";

/**
 * What a bot waits for in its thread, over the message field: who asks, what, then the answers.
 * Questions, approvals and plans share this frame. Folded, it keeps only its title.
 */
export function AskCard({
  label,
  bot,
  environmentId,
  waiting = true,
  title,
  note,
  position,
  dismiss,
  footer,
  dir,
  collapsed: heldCollapsed,
  onCollapsedChange,
  optionShortcuts = 0,
  children,
}: {
  /** Names the card for screen readers. */
  readonly label: string;
  /** The bot that waits, null for a thread without one. */
  readonly bot: Bot | null;
  readonly environmentId: EnvironmentId;
  /** False once nothing can answer it any more. */
  readonly waiting?: boolean;
  readonly title: ReactNode;
  /** What comes with the title, quieter. */
  readonly note?: ReactNode;
  /** "2 of 3", when more than one waits. */
  readonly position?: ReactNode;
  /** The cross that puts the request aside without an answer. */
  readonly dismiss?: {
    readonly label: string;
    readonly disabled: boolean;
    readonly run: () => void;
  };
  readonly footer?: ReactNode;
  readonly dir?: "ltr" | "rtl" | undefined;
  /** Given by a card that must know whether it is folded. */
  readonly collapsed?: boolean;
  readonly onCollapsedChange?: (collapsed: boolean) => void;
  /** How many numbers pick an answer here, for the typing that goes to the message field. */
  readonly optionShortcuts?: number;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const [ownCollapsed, setOwnCollapsed] = useState(false);
  const collapsed = heldCollapsed ?? ownCollapsed;
  const { clipped, ref } = useClipped();
  const face =
    bot === null ? null : (
      <BotFace
        environmentId={environmentId}
        bot={bot}
        size={collapsed ? 24 : 32}
        state={waiting ? "waiting" : "idle"}
      />
    );
  const fold = collapsed ? gt`Show the request` : gt`Hide the request`;
  return (
    <section
      aria-label={label}
      dir={dir}
      data-slot="nd-ask-card"
      data-testid="ask-card"
      data-pending-user-input-options={optionShortcuts > 0 ? optionShortcuts : undefined}
      className="@container relative overflow-hidden rounded-nd-panel border border-nd-line-selected bg-nd-panel text-nd-body text-nd-text"
    >
      {/* One button in both states, so the keyboard keeps its place. */}
      <div
        className={cn(
          "absolute end-2.5 z-1 flex items-center gap-1 rounded-nd-control bg-nd-panel text-nd-text-faint",
          collapsed ? "top-2" : "top-2.5",
        )}
      >
        {position === undefined ? null : (
          <span className="px-1.5 tabular-nums select-none">{position}</span>
        )}
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-expanded={!collapsed}
          aria-label={fold}
          title={fold}
          onClick={() => {
            setOwnCollapsed(!collapsed);
            onCollapsedChange?.(!collapsed);
          }}
        >
          <ChevronDownIcon aria-hidden className={cn(collapsed && "rotate-180")} />
        </Button>
        {dismiss === undefined ? null : (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={dismiss.label}
            title={dismiss.label}
            disabled={dismiss.disabled}
            onClick={dismiss.run}
          >
            <XIcon aria-hidden />
          </Button>
        )}
      </div>
      {collapsed ? (
        <div className="flex min-h-10 items-center gap-2.5 ps-3.5 pe-32 font-medium">
          {face}
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </div>
      ) : (
        <>
          <div
            ref={ref}
            className="max-h-[max(132px,calc(100vh-440px))] overflow-y-auto overscroll-contain [scrollbar-width:thin]"
          >
            <div>
              <header className="flex items-start gap-3 px-3.5 py-3">
                {face}
                <div className="flex min-h-8 min-w-0 flex-1 flex-col justify-center pe-28">
                  <h3 className="text-sm leading-5 font-semibold wrap-anywhere">{title}</h3>
                  {note === undefined ? null : (
                    <div className="text-nd-text-muted wrap-anywhere">{note}</div>
                  )}
                </div>
              </header>
              {children === undefined ? null : (
                <div className="divide-y divide-nd-line border-t border-nd-line">{children}</div>
              )}
            </div>
          </div>
          {clipped ? (
            <RequestNote className="border-t border-nd-line py-1.5 text-nd-text-muted">
              {gt`Scroll to read all of it.`}
            </RequestNote>
          ) : null}
          {footer}
        </>
      )}
    </section>
  );
}
