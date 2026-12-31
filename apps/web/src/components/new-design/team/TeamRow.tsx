import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { messagePreviewLine } from "@yunoo/client-runtime/state/botMailRows";
import { type BotMood, botLine, formatBotTime } from "@yunoo/client-runtime/state/botStatus";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/models";
import type { ContextMenuSource, EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT, useMessages } from "gt-react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { ProjectFavicon } from "../../ProjectFavicon";
import { useBotMood } from "../../sidebar/useBotMood";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { FlatFace } from "../FlatFace";
import type { TeamBot } from "./team.logic";

const MAX_PROJECTS = 2;

/** A bot's state in words, with its color; a bot that just finished is at rest. */
function useBotStateLabel(mood: BotMood) {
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
      return {
        text: gt({ context: "mood of a bot" })`Idle`,
        className: "text-nd-text-faint",
      };
  }
}

function LastActive({ at }: { readonly at: string }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const nowMinute = useNowMinute();
  return formatBotTime({
    at,
    now: Date.parse(`${nowMinute}:00Z`),
    locale,
    yesterday: gt({ context: "the day before today, in a list" })`Yesterday`,
  });
}

function RowProjects({ projects }: { readonly projects: ReadonlyArray<EnvironmentProject> }) {
  if (projects.length === 0) return <span className="w-13 shrink-0 max-lg:hidden" />;
  const shown = projects.length > MAX_PROJECTS + 1 ? projects.slice(0, MAX_PROJECTS) : projects;
  const names = projects.map((project) => project.title).join(", ");
  return (
    <SharedTooltipTrigger
      render={<span className="flex w-13 shrink-0 items-center gap-1 max-lg:hidden" />}
      label={names}
    >
      <span className="sr-only">{names}</span>
      {shown.map((project) => (
        <span key={project.id} aria-hidden className="flex shrink-0">
          <ProjectFavicon
            project={project}
            className={cn("rounded-sm", projects.length > MAX_PROJECTS ? "size-4" : "size-4.5")}
          />
        </span>
      ))}
      {shown.length < projects.length ? (
        <span aria-hidden className="text-2xs text-nd-text-faint tabular-nums">
          +{projects.length - shown.length}
        </span>
      ) : null}
    </SharedTooltipTrigger>
  );
}

/** One bot of the team: its face and state, its name and role, what it last said and where. */
export function TeamRow(props: {
  readonly environmentId: EnvironmentId;
  readonly entry: TeamBot;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  /** The list shows the owner's own order, so the row can be dragged in it. */
  readonly canDrag: boolean;
  readonly onOpen: () => void;
  readonly onMenu: (
    position: { readonly x: number; readonly y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { entry, environmentId } = props;
  const { bot } = entry;
  const mood = useBotMood(entry.threads);
  const state = useBotStateLabel(mood);
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: bot.id,
    disabled: !props.canDrag,
  });
  return (
    <li
      ref={setNodeRef}
      {...listeners}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "list-none [contain-intrinsic-size:auto_--spacing(15)] [content-visibility:auto]",
        isDragging && "relative z-10 bg-nd-raised",
      )}
    >
      <button
        type="button"
        data-testid={`team-bot-${bot.id}`}
        data-mood={mood}
        onClick={props.onOpen}
        onContextMenu={(event) => {
          event.preventDefault();
          props.onMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
        }}
        onKeyDown={openContextMenuFromKeyboard}
        className="flex h-15 w-full cursor-pointer items-center gap-3 border-b border-nd-line px-5 text-start text-nd-body text-nd-text outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:px-3"
      >
        <span aria-hidden className="flex shrink-0">
          <FlatFace
            environmentId={environmentId}
            bot={bot}
            mood={mood}
            decisions={entry.decisions}
            size={34}
          />
        </span>{" "}
        <span className="w-43 min-w-0 shrink-0 max-md:w-auto max-md:flex-1">
          <span className="block truncate text-sm leading-5 font-semibold">{bot.name}</span>{" "}
          <span className="block truncate text-xs text-nd-text-muted">{bot.role}</span>
        </span>{" "}
        <span className={cn("w-21 shrink-0 truncate text-nd-control", state.className)}>
          {state.text}
        </span>{" "}
        <span className="min-w-0 flex-1 truncate text-nd-text-muted max-md:hidden">
          {entry.message === null ? null : messagePreviewLine(entry.message, m)}
        </span>{" "}
        <RowProjects projects={props.projects} />{" "}
        <span className="w-16 shrink-0 text-end text-xs text-nd-text-faint tabular-nums max-lg:hidden">
          {entry.threadCount === 0
            ? null
            : gt`${plural(
                { count: entry.threadCount },
                {
                  one: part`${{ count: entry.threadCount }} thread`,
                  other: part`${{ count: entry.threadCount }} threads`,
                },
              )}`}
        </span>{" "}
        <span className="w-13 shrink-0 truncate text-end text-xs text-nd-text-faint tabular-nums">
          {entry.lastAt === null ? null : <LastActive at={entry.lastAt} />}
        </span>
      </button>
    </li>
  );
}
