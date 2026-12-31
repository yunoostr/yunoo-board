import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { T, Var } from "gt-react";
import type { ComponentProps, ReactNode, Ref } from "react";

import { cn } from "~/lib/utils";
import { BotFace } from "../../bots/BotFace";

/** A name in a line of the app: it keeps to its own direction. */
export const BotName = ({ children }: { readonly children: string }) => (
  <bdi className="font-medium text-nd-text wrap-anywhere">{children}</bdi>
);

/**
 * What a bot asks, where it came in the conversation. The first line is the app's: who asks, and
 * whom. What the bot wrote stands under it, so its text never passes for the app's.
 */
export function ConversationCard({
  ref,
  bot,
  environmentId,
  who,
  time,
  quiet = false,
  title,
  detail,
  corner,
  children,
  className,
  ...props
}: Omit<ComponentProps<"section">, "title" | "ref"> & {
  readonly ref?: Ref<HTMLElement>;
  /** Null for a thread without a bot, and for a bot that is gone. */
  readonly bot: Bot | null;
  readonly environmentId: EnvironmentId;
  readonly who: ReactNode;
  readonly time: ReactNode;
  /** Nothing is asked of the person. */
  readonly quiet?: boolean;
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly corner?: ReactNode;
}) {
  return (
    <section
      ref={ref}
      data-slot="nd-conversation-card"
      className={cn(
        "@container overflow-hidden rounded-nd-panel border bg-nd-panel text-nd-body leading-5 text-nd-text outline-none",
        quiet ? "border-nd-line" : "border-nd-line-selected",
        className,
      )}
      {...props}
    >
      <header className="flex items-start gap-3 px-3.5 py-3">
        {bot === null ? null : (
          <BotFace
            environmentId={environmentId}
            bot={bot}
            size={32}
            state={quiet ? "idle" : "waiting"}
          />
        )}
        <div className="min-w-0 flex-1 wrap-anywhere">
          <div className="flex items-start gap-3 text-nd-text-muted">
            <p className="min-w-0 flex-1">{who}</p>
            <span className="shrink-0 text-xs leading-5 tabular-nums">{time}</span>
            {corner}
          </div>
          <div
            role="heading"
            aria-level={3}
            dir="auto"
            className={cn(
              "mt-0.5 text-nd-ask leading-5.5 text-pretty select-text",
              quiet ? "font-medium" : "font-semibold",
            )}
          >
            {title}
          </div>
          {detail === undefined || detail === null ? null : (
            <div dir="auto" className="mt-0.75 text-sm leading-5.5 text-nd-text-muted select-text">
              {detail}
            </div>
          )}
        </div>
      </header>
      {children}
    </section>
  );
}

/** A line under the card's words, starting where they start. */
export const CardLine = ({ className, ...props }: ComponentProps<"div">) => (
  <div
    className={cn(
      "flex items-center gap-3 border-t border-nd-line py-1.75 ps-3.5 pe-1.75",
      className,
    )}
    {...props}
  />
);

/** Keeps a line without a face or a number under the title. */
export const UNDER_TITLE = "ps-14.5 @max-[470px]:ps-3.5";

/** « Nour is waiting for your answer », or the agent of a thread without a bot. */
export function WaitsForYou({ name }: { readonly name: string | null }) {
  return name === null ? (
    <T>The agent is waiting for your answer</T>
  ) : (
    <T>
      <Var>
        <BotName>{name}</BotName>
      </Var>{" "}
      is waiting for your answer
    </T>
  );
}
