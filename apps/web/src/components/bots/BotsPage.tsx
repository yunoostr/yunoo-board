import { useNavigate } from "@tanstack/react-router";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { LayoutGridIcon, ListIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import * as Schema from "effect/Schema";
import { Fragment } from "react";

import { isElectron } from "~/env";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { useVisibleThreadShells } from "~/state/entities";
import { useBotsBySpace, useEditableSpaceServers } from "~/state/spaces";
import { RelativeTime } from "../RelativeTime";
import { type BotMood, botThreads } from "@yunoo/client-runtime/state/botStatus";
import { spaceKey, spaceRefOf } from "@yunoo/client-runtime/state/open-space";
import { botLookOf } from "@yunoo/shared/botLook";
import { SpaceHeading } from "../new-design/spaces/SpaceIcon";
import { useChangeSpaceItem } from "../new-design/spaces/useSpaceActions";
import { useBotMood } from "../sidebar/useBotMood";
import { SidebarInset } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BotAvatar } from "./BotAvatar";
import { BotEnvironmentBadge, DisconnectedEnvironmentLines } from "./BotEnvironment";
import { hasSeveralEnvironments } from "./botAddress.logic";
import { BotsEmptyState } from "./BotsEmptyState";
import { BadgedPicture, Bouille } from "./Bouille";

const BotsView = Schema.Literals(["grid", "list"]);
const VIEWS_KEY = "yunoo:bots-view";

function useMoodLabel() {
  const gt = useGT();
  return (mood: BotMood) => {
    switch (mood) {
      case "working":
        return gt`Working`;
      case "waiting":
        return gt`Waiting for your decision`;
      case "done":
        return gt`Done`;
      case "error":
        return gt`Error`;
      case "idle":
        return gt`Idle`;
    }
  };
}

/** The bot's face: a Bouille for the drawn characters, the still picture for an imported photo. */
function BotFace(props: {
  environmentId: EnvironmentId | null;
  bot: Bot;
  mood: BotMood;
  size: number;
}) {
  const { picture } = props.bot;
  return picture.kind === "yunoo" ? (
    <Bouille {...botLookOf(picture)} state={props.mood} size={props.size} className="shrink-0" />
  ) : (
    <BadgedPicture state={props.mood} size={props.size}>
      <BotAvatar
        environmentId={props.environmentId}
        bot={props.bot}
        className="size-full bg-muted"
      />
    </BadgedPicture>
  );
}

function BotEntry(props: {
  environmentId: EnvironmentId;
  bot: Bot;
  view: "grid" | "list";
  showEnvironment: boolean;
  /** This device may move the bot to another space. */
  canChangeSpace: boolean;
}) {
  const { bot, view } = props;
  const changeSpace = useChangeSpaceItem();
  const navigate = useNavigate();
  const moodLabel = useMoodLabel();
  const threads = botThreads(useVisibleThreadShells(), props.environmentId, bot.id);
  const mood = useBotMood(threads);
  const last = threads.reduce<(typeof threads)[number] | null>(
    (latest, thread) =>
      latest === null || thread.updatedAt.localeCompare(latest.updatedAt) > 0 ? thread : latest,
    null,
  );
  const open = () =>
    void navigate({
      to: "/bots/$environmentId/$botId",
      params: { environmentId: props.environmentId, botId: bot.id },
    });
  return (
    <li className="list-none">
      <button
        type="button"
        data-testid={`bots-page-bot-${bot.id}`}
        data-mood={mood}
        onClick={open}
        onKeyDown={props.canChangeSpace ? openContextMenuFromKeyboard : undefined}
        onContextMenu={
          props.canChangeSpace
            ? (event) => {
                event.preventDefault();
                const position = { x: event.clientX, y: event.clientY };
                void readLocalApi()
                  ?.contextMenu.show(
                    [changeSpace.item(props.environmentId, bot.id)],
                    position,
                    contextMenuSourceOf(event),
                  )
                  .then((choice) => {
                    if (choice !== null) changeSpace.choose(props.environmentId, bot, choice);
                  });
              }
            : undefined
        }
        className={cn(
          "w-full cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          mood === "waiting" ? "bg-muted" : "bg-card",
          view === "grid"
            ? "flex flex-col items-center gap-1 rounded-2xl border px-4 py-6 text-center hover:bg-muted"
            : "flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-muted",
        )}
      >
        <BotFace
          environmentId={props.environmentId}
          bot={bot}
          mood={mood}
          size={view === "grid" ? 96 : 24}
        />
        {view === "grid" ? (
          <>
            <span className="mt-2 max-w-full truncate font-semibold">{bot.name}</span>
            {props.showEnvironment ? (
              <BotEnvironmentBadge environmentId={props.environmentId} />
            ) : null}
            {bot.role === "" ? null : (
              <span className="max-w-full truncate text-sm text-muted-foreground">{bot.role}</span>
            )}
            <span className="text-xs text-muted-foreground">{moodLabel(mood)}</span>
          </>
        ) : (
          <>
            <span className="shrink-0 font-medium">{bot.name}</span>
            {props.showEnvironment ? (
              <BotEnvironmentBadge environmentId={props.environmentId} />
            ) : null}
            <span className="min-w-0 shrink-[2] truncate text-sm text-muted-foreground">
              {bot.role}
            </span>
            <span className="ms-auto min-w-0 truncate text-sm text-muted-foreground">
              {last === null ? moodLabel(mood) : last.title}
            </span>
            {last === null ? null : (
              <span className="shrink-0 text-xs text-muted-foreground">
                <RelativeTime timestamp={last.updatedAt} />
              </span>
            )}
          </>
        )}
      </button>
    </li>
  );
}

function BotsContent(props: { parts: ReturnType<typeof useBotsBySpace>["parts"] }) {
  const gt = useGT();
  const [view, setView] = useLocalStorage(VIEWS_KEY, "grid", BotsView);
  const spaceServers = useEditableSpaceServers();
  const entries = props.parts.flatMap((part) => part.entries);
  if (entries.length === 0) {
    return <BotsEmptyState />;
  }
  const showEnvironment = hasSeveralEnvironments(entries);
  return (
    <WorkspacePageContainer>
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">
          <T>Your team</T>
        </h1>
        <ToggleGroup
          aria-label={gt`View`}
          value={[view]}
          onValueChange={(values) => {
            const next = values[0];
            if (next === "grid" || next === "list") setView(next);
          }}
        >
          <Toggle value="grid" aria-label={gt`Grid`}>
            <LayoutGridIcon />
            <T>Grid</T>
          </Toggle>
          <Toggle value="list" aria-label={gt`List`}>
            <ListIcon />
            <T>List</T>
          </Toggle>
        </ToggleGroup>
      </div>
      {props.parts.map(({ space, entries }) => (
        <Fragment key={space === null ? "all" : spaceKey(spaceRefOf(space))}>
          {space === null ? null : <SpaceHeading space={space} />}
          <ul
            className={
              view === "grid"
                ? "grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3"
                : "flex flex-col gap-1"
            }
          >
            {entries.map(({ environmentId, bot }) => (
              <BotEntry
                key={`${environmentId}:${bot.id}`}
                environmentId={environmentId}
                bot={bot}
                view={view}
                showEnvironment={showEnvironment}
                canChangeSpace={spaceServers.includes(environmentId)}
              />
            ))}
          </ul>
        </Fragment>
      ))}
    </WorkspacePageContainer>
  );
}

export function BotsPage() {
  const gt = useGT();
  const { parts, loaded } = useBotsBySpace();
  return (
    <SidebarInset
      {...workspaceAreaProps("bots", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Bots breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <T>Bots</T>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          <DisconnectedEnvironmentLines />
          {loaded ? <BotsContent parts={parts} /> : null}
        </div>
      </div>
    </SidebarInset>
  );
}
