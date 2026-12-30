import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  type BotMood,
  type BotThread,
  botLine,
  botLineMessage,
  formatBotTime,
  latestBotMessage,
} from "@yunoo/client-runtime/state/botStatus";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { BotId, ContextMenuSource, EnvironmentId } from "@yunoo/contracts";
import { botLookOf } from "@yunoo/shared/botLook";
import { useGT } from "gt-react";
import { GripVerticalIcon } from "lucide-react";
import { type ComponentProps, type CSSProperties, memo } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { BotAvatar } from "../bots/BotAvatar";
import { BotEnvironmentBadge } from "../bots/BotEnvironment";
import { BadgedPicture, Bouille } from "../bots/Bouille";
import { JumpHintBadge } from "../sidebar/SidebarThreadRow";
import { useBotMood } from "../sidebar/useBotMood";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { sameThreads } from "./botBar.logic";

export interface BotBarRowProps {
  readonly environmentId: EnvironmentId;
  readonly bot: ShownBot;
  /** All the bot's threads, settled ones too: a run that just ended still moves its face. */
  readonly threads: ReadonlyArray<BotThread>;
  /** How many of its threads wait for the person. */
  readonly decisions: number;
  readonly running: boolean;
  /** One of its threads waits for another bot's answer. */
  readonly waits: boolean;
  /** One of its threads finished since the person last opened it. */
  readonly unread: boolean;
  /** Its chat, one of its threads or its page is open. */
  readonly selected: boolean;
  /** The shortcut that opens the bot, while its modifier is held. */
  readonly jumpLabel: string | null;
  /** The bots span several environments: the row then names its own. */
  readonly showEnvironment: boolean;
  /** The environment is disconnected: the row is only a memory of the bot, and opens nothing. */
  readonly away: boolean;
  readonly canMove: boolean;
  /** The folded bar: the face alone. */
  readonly compact: boolean;
  readonly onOpen: (environmentId: EnvironmentId, botId: BotId) => void;
  readonly onMenu: (
    environmentId: EnvironmentId,
    botId: BotId,
    position: { readonly x: number; readonly y: number },
    source: ContextMenuSource,
  ) => void;
  readonly onStep: (environmentId: EnvironmentId, botId: BotId, step: -1 | 1) => void;
}

/** The bot's face in one flat color, with its state. */
export function FlatFace(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: ShownBot;
  readonly mood?: BotMood;
  readonly decisions?: number;
  /** Edge in px. */
  readonly size?: number;
  /** Only its picture, for a list to choose from. */
  readonly still?: boolean;
}) {
  const { picture } = props.bot;
  const { mood = "idle", decisions = 0, size = 36, still = false } = props;
  // One question is a question mark; several say how many.
  const count = decisions > 1 ? { count: decisions } : {};
  if (picture.kind !== "yunoo") {
    return (
      <BadgedPicture state={mood} size={size} {...count}>
        <BotAvatar
          environmentId={props.environmentId}
          bot={props.bot}
          className="size-full bg-nd-control"
        />
      </BadgedPicture>
    );
  }
  const look = botLookOf(picture);
  return (
    <span
      className="flex [&_[data-part=gleam]]:hidden [&_[data-part=shadow]]:fill-(--nd-face) [&_[data-part=shadow]]:stroke-0"
      style={{ "--nd-face": look.color } as CSSProperties}
    >
      <Bouille {...look} still={still} state={mood} size={size} {...count} />
    </span>
  );
}

/** What a screen reader hears for the face. */
function useStatusLabel(mood: BotMood, props: BotBarRowProps) {
  const gt = useGT();
  if (props.decisions > 0) {
    return mood === "error"
      ? gt`Error, ${{ count: props.decisions }} waiting for you`
      : gt`${{ count: props.decisions }} waiting for you`;
  }
  if (mood === "error") return gt`Error`;
  if (props.running) return gt`Working`;
  if (props.waits) return gt`Waiting`;
  return mood === "done" ? gt`Done` : gt`Idle`;
}

/** The colored state that leads the second line; null for a bot at rest. */
function useLead(mood: BotMood) {
  const gt = useGT();
  switch (botLine({ mood, away: false })) {
    case "working":
      return {
        text: gt({ context: "a bot's status, leads its last message" })`Working`,
        className: "text-success-foreground",
      };
    case "waiting":
      return {
        text: gt({ context: "a bot's status, leads its last message" })`Your turn`,
        className: "text-warning-foreground",
      };
    case "error":
      return {
        text: gt({ context: "a bot's status, leads its last message" })`Error`,
        className: "text-destructive-foreground",
      };
    case "offline":
    case "rest":
      return null;
  }
}

function useLastActive(threads: ReadonlyArray<BotThread>, messageAt: string | null) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const nowMinute = useNowMinute();
  const at = threads.reduce<string | null>(
    (newest, thread) => (newest === null || thread.updatedAt > newest ? thread.updatedAt : newest),
    messageAt,
  );
  return at === null
    ? ""
    : formatBotTime({
        at,
        now: Date.parse(`${nowMinute}:00Z`),
        locale,
        yesterday: gt({ context: "the day before today, in a list" })`Yesterday`,
      });
}

/** The row's content. A drag or another bot's news moves the row around it without drawing it again. */
const BotBarLine = memo(
  function BotBarLine(props: BotBarRowProps) {
    const gt = useGT();
    const { environmentId, bot, compact } = props;
    const mood = useBotMood(props.threads);
    const status = useStatusLabel(mood, props);
    const lead = useLead(mood);
    const latest = latestBotMessage(props.threads);
    const message = botLineMessage({
      message: latest?.text ?? null,
      role: bot.role,
      hasLead: lead !== null,
    });
    const time = useLastActive(props.threads, latest?.at ?? null);
    const button: ComponentProps<"button"> = {
      type: "button",
      disabled: props.away,
      onClick: () => props.onOpen(environmentId, bot.id),
      onContextMenu: (event) => {
        event.preventDefault();
        props.onMenu(
          environmentId,
          bot.id,
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        );
      },
      onKeyDown: (event) => {
        openContextMenuFromKeyboard(event);
        if (!props.canMove || !event.altKey || event.metaKey || event.ctrlKey) return;
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        props.onStep(environmentId, bot.id, event.key === "ArrowUp" ? -1 : 1);
      },
      "aria-current": props.selected ? "page" : undefined,
      "aria-keyshortcuts": props.canMove ? "Alt+ArrowUp Alt+ArrowDown" : undefined,
      className: cn(
        "relative flex w-full cursor-pointer items-center rounded-nd-item border border-transparent text-left text-nd-text outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed disabled:opacity-50",
        compact ? "h-12.5 justify-center" : "h-14.5 gap-2.5 ps-2.75 pe-2.5",
        props.selected &&
          "border-nd-line-selected bg-nd-selected-in-panel hover:bg-nd-selected-in-panel",
      ),
    };
    const data = {
      "data-bot-row": `${environmentId}:${bot.id}`,
      "data-testid": `bot-bar-${bot.id}`,
      "data-unread": props.unread ? "" : undefined,
    };
    const face = (
      <span role="img" aria-label={status} className="flex shrink-0">
        <FlatFace environmentId={environmentId} bot={bot} mood={mood} decisions={props.decisions} />
      </span>
    );
    const unread = props.unread ? <span className="sr-only">{gt`Unread`} </span> : null;
    const news = (
      // Says a new count once: the text only changes with the count.
      <span role="status" className="sr-only">
        {props.decisions > 0
          ? gt`${{ name: bot.name }}: ${{ count: props.decisions }} waiting for you`
          : ""}
      </span>
    );
    if (compact) {
      return (
        <>
          <SharedTooltipTrigger
            render={<button {...button} {...data} />}
            label={bot.name}
            side="right"
          >
            {face} <span className="sr-only">{bot.name} </span>
            {unread}
            {props.jumpLabel === null ? null : (
              <span className="absolute end-0 top-0">
                <JumpHintBadge label={props.jumpLabel} />
              </span>
            )}
          </SharedTooltipTrigger>
          {news}
        </>
      );
    }
    return (
      <>
        <button {...button} {...data}>
          {props.canMove ? (
            // The whole row drags; the grip only tells so on hover.
            <GripVerticalIcon
              aria-hidden
              className="pointer-events-none absolute -start-px size-3 text-nd-text-faint opacity-0 group-hover/bot:opacity-100"
            />
          ) : null}
          {face}{" "}
          <span className="flex min-w-0 flex-1 flex-col gap-px">
            <span className="flex h-5 items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-sm leading-5 font-semibold">
                {bot.name}
              </span>{" "}
              {props.jumpLabel !== null ? (
                <JumpHintBadge label={props.jumpLabel} />
              ) : (
                <span className="shrink-0 text-xs leading-5 text-nd-text-faint tabular-nums">
                  {time}
                </span>
              )}
            </span>{" "}
            <span
              className={cn(
                "flex min-w-0 items-center gap-1 text-xs",
                props.unread ? "text-nd-text" : "text-nd-text-muted",
              )}
            >
              {props.showEnvironment ? (
                <span className="flex shrink-0">
                  <BotEnvironmentBadge environmentId={environmentId} />
                </span>
              ) : null}
              {unread}
              <span className="min-w-0 truncate">
                {lead === null ? null : (
                  // The face's label already says the state to a screen reader.
                  <span aria-hidden className={lead.className}>
                    {lead.text}
                  </span>
                )}
                {lead !== null && message !== "" ? <span aria-hidden> · </span> : null}
                {message}
              </span>
            </span>
          </span>
        </button>
        {news}
      </>
    );
  },
  ({ threads: before, ...previous }, { threads: after, ...next }) =>
    sameThreads(before, after) &&
    (Object.keys(next) as ReadonlyArray<keyof typeof next>).every((key) =>
      Object.is(previous[key], next[key]),
    ),
);

/** One bot: its face and state, its name, when it last spoke and what it said. */
export function BotBarRow(props: BotBarRowProps) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.bot.id,
    disabled: !props.canMove,
  });
  return (
    <li
      ref={setNodeRef}
      {...listeners}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      // Rows off screen skip their style, layout and paint; their height is fixed, so nothing jumps.
      className={cn(
        "group/bot relative list-none [content-visibility:auto]",
        props.compact
          ? "[contain-intrinsic-size:auto_--spacing(12.5)]"
          : "[contain-intrinsic-size:auto_--spacing(14.5)]",
        isDragging && "z-10 rounded-nd-item bg-nd-raised",
      )}
    >
      <BotBarLine {...props} />
    </li>
  );
}
