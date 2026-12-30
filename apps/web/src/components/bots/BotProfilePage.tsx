import { useAtomValue } from "@effect/atom-react";
import { Tabs } from "@base-ui/react/tabs";
import { useNavigate } from "@tanstack/react-router";
import type { Bot, BotId, BotMemoryPath, EnvironmentId, ScheduledTask } from "@yunoo/contracts";
import { ArrowLeftIcon, PlusIcon, SettingsIcon } from "lucide-react";
import { part, plural, T, useGT, useLocale, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import {
  useBotDetails,
  useBotMemory,
  useDisconnectedEnvironments,
  useEnvironmentBots,
  useBotMail,
} from "~/state/bots";
import { useAutomations } from "~/state/automations";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useProject, useProjects, useVisibleThreadShells } from "~/state/entities";
import { AutomationRow, keyOf } from "../automations/AutomationsPage";
import { AutomationsUnread } from "../automations/AutomationsUnread";
import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import { ProjectFavicon } from "../ProjectFavicon";
import ChatMarkdown from "../ChatMarkdown";
import { runtimeModeConfig } from "../chat/runtimeModeConfig";
import {
  botThreads,
  rootBotThreads,
  summarizeBotThreads,
  type BotThread,
} from "@yunoo/client-runtime/state/botStatus";
import { botLookOf } from "@yunoo/shared/botLook";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { useBotMood } from "../sidebar/useBotMood";
import {
  ScheduledTaskEditorDialog,
  ScheduledTaskRow,
  ScheduledTaskRowsSkeleton,
} from "../settings/ScheduledTasksSettings";
import { SettingsGroup } from "../settings/SettingsGroup";
import { firstBotProjectId } from "../settings/scheduledTasksSettings.logic";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";
import { BotAppsRow } from "./BotAppsRow";
import { BotAvatar } from "./BotAvatar";
import { BotEnvironmentBadge } from "./BotEnvironment";
import { findEnvironmentBot, hasSeveralEnvironments } from "./botAddress.logic";
import { BadgedPicture, Bouille } from "./Bouille";
import { EditLookButton } from "./EditLookButton";
import {
  botActivityFeed,
  filterBotActivity,
  parseMemoryIndex,
  type ActivityDirection,
  type ActivityKind,
  type BotActivityEntry,
  splitBotTasks,
  type BotProfileTab,
  type MemoryEntry,
} from "./botProfile.logic";

const noop = () => {};
const TAB_CLASS =
  "-mb-px cursor-pointer border-b-2 border-transparent px-1 pb-2 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground data-[active]:border-foreground data-[active]:text-foreground";
const CARD_CLASS = "divide-y divide-border overflow-hidden rounded-xl border bg-card";
const ROW_CLASS = "flex min-w-0 items-center justify-between gap-4 px-4 py-3 text-sm";

function Muted({ children }: { readonly children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}

function useShortDate() {
  const locale = useLocale();
  return (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleDateString(locale, { month: "short", day: "numeric" });
  };
}

function useShortDateTime() {
  const locale = useLocale();
  return (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleString(locale, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        });
  };
}

function BotNotFound() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>
          <T>Bot not found</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>This bot no longer exists.</T>
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function ProfileTab({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const resolve = useMessages();
  const details = useBotDetails(environmentId, bot.id);
  const projects = useProjects();
  const projectTitles = bot.projects.flatMap((id) => {
    const title = projects.find((project) => project.id === id)?.title;
    return title === undefined ? [] : [title];
  });
  const model =
    bot.model === null
      ? null
      : [bot.model.model, bot.effort].filter((part) => part !== null).join(", ");
  const none = (
    <Muted>
      <T>None</T>
    </Muted>
  );
  return (
    <div className={CARD_CLASS}>
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        <div>
          <div className="font-medium">
            <T>Instructions</T>
          </div>
          {/* oxlint-disable-next-line yunoo/no-untranslated-copy -- a file name */}
          <div className="text-xs text-muted-foreground">SOUL.md</div>
        </div>
        {details.data === null ? (
          <Muted>{details.error ?? <T>Loading…</T>}</Muted>
        ) : details.data.instructions.trim() === "" ? (
          <Muted>
            <T>No instructions yet</T>
          </Muted>
        ) : (
          <ChatMarkdown text={details.data.instructions} cwd={undefined} parseRawHtml={false} />
        )}
      </div>
      <div className={ROW_CLASS}>
        <span className="font-medium">
          <T>Projects</T>
        </span>
        <span className="flex flex-wrap justify-end gap-1.5">
          {projectTitles.length === 0
            ? none
            : projectTitles.map((title) => (
                <Badge key={title} variant="outline" size="control">
                  {title}
                </Badge>
              ))}
        </span>
      </div>
      <div className={ROW_CLASS}>
        <span className="font-medium">
          <T>Model</T>
        </span>
        {model === null ? (
          <Muted>
            <T>Default</T>
          </Muted>
        ) : (
          <span>{model}</span>
        )}
      </div>
      <div className={ROW_CLASS}>
        <span className="font-medium">
          <T>Permissions</T>
        </span>
        <span>{resolve(runtimeModeConfig[bot.permissions].label)}</span>
      </div>
      <div className={ROW_CLASS}>
        <span className="font-medium">
          <T>Skills</T>
        </span>
        <span className="flex flex-wrap justify-end gap-1.5">
          {bot.skills.length === 0
            ? none
            : bot.skills.map((skill) => (
                <Badge key={skill} variant="outline" size="control">
                  {skill}
                </Badge>
              ))}
        </span>
      </div>
      <BotAppsRow environmentId={environmentId} bot={bot} />
    </div>
  );
}

function TaskRow({ thread }: { readonly thread: BotThread }) {
  const navigate = useNavigate();
  const shortDate = useShortDate();
  const project = useProject(scopeProjectRef(thread.environmentId, thread.projectId));
  return (
    <li>
      <button
        type="button"
        className={`${ROW_CLASS} w-full cursor-pointer text-left hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none`}
        onClick={() =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: { environmentId: thread.environmentId, threadId: thread.id },
          })
        }
      >
        <span className="min-w-0 truncate font-medium">{thread.title}</span>
        <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
          {/* A thread with no project says nothing here: no "No project". */}
          {project === null || project.isScratch ? null : (
            <span className="flex min-w-0 items-center gap-1.5">
              <span aria-hidden className="flex shrink-0">
                <ProjectFavicon project={project} className="size-3.5 shrink-0" />
              </span>
              <span className="truncate">{project.title}</span>
            </span>
          )}
          <span>{shortDate(thread.updatedAt)}</span>
        </span>
      </button>
    </li>
  );
}

function TaskGroup({
  title,
  threads,
}: {
  readonly title: ReactNode;
  readonly threads: ReadonlyArray<BotThread>;
}) {
  if (threads.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
      <ul className={CARD_CLASS}>
        {threads.map((thread) => (
          <TaskRow key={thread.id} thread={thread} />
        ))}
      </ul>
    </section>
  );
}

export function TasksTab({ threads }: { readonly threads: ReadonlyArray<BotThread> }) {
  const { inProgress, done } = splitBotTasks(threads);
  if (threads.length === 0) {
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyTitle>
            <T>No tasks yet</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>Tasks this bot works on appear here.</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <TaskGroup title={<T>In progress</T>} threads={inProgress} />
      <TaskGroup title={<T>Done</T>} threads={done} />
    </div>
  );
}

function AutomationsTab({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const gt = useGT();
  const environment = useEnvironment(environmentId);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const query = useEnvironmentQuery(
    connected ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
    useMessages(),
  );
  const [editing, setEditing] = useState<ScheduledTask | "new" | null>(null);
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const canCreate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const hasProject = firstBotProjectId(bot, projects) !== undefined;
  const { entries, loading, unread, waiting } = useAutomations();
  if (!connected) {
    return <Muted>{gt`${{ label: environment?.label ?? environmentId }} is disconnected.`}</Muted>;
  }
  if (query.error) return <Muted>{query.error}</Muted>;
  if (!query.data || loading.includes(environmentId)) {
    return <ScheduledTaskRowsSkeleton />;
  }
  // Those it is a step of, too. None from a server that does not say which bots they wake: its
  // tasks are listed as they are with automations off.
  const automations = entries.filter(
    (entry) =>
      entry.environmentId === environmentId && entry.automation.bots?.includes(bot.id) === true,
  );
  const held = new Set(automations.map(({ automation }) => automation.task));
  const tasks = query.data.tasks.filter((task) => task.botId === bot.id && !held.has(task.id));
  const failed = unread.find((each) => each.environmentId === environmentId);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-end gap-3">
        {hasProject ? null : <Muted>{gt`Add a project to ${{ name: bot.name }} first.`}</Muted>}
        <Button size="sm" disabled={!hasProject || !canCreate} onClick={() => setEditing("new")}>
          <PlusIcon />
          <T>New automation</T>
        </Button>
      </div>
      {failed === undefined ? null : (
        <AutomationsUnread environmentId={environmentId} isListed={failed.isListed} />
      )}
      {automations.length === 0 ? null : (
        <ul className="[&>li:last-child>div]:border-b-0">
          {automations.map((entry) => (
            <AutomationRow key={keyOf(entry)} entry={entry} approval={waiting.get(keyOf(entry))} />
          ))}
        </ul>
      )}
      {tasks.length === 0 &&
      (automations.length > 0 || failed !== undefined) ? null : tasks.length === 0 ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyDescription>
              {gt`${{ name: bot.name }} has no automations yet. Ask ${{ name: bot.name }} to schedule something.`}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <SettingsGroup>
          {tasks.map((task) => (
            <ScheduledTaskRow
              key={task.id}
              environmentId={environmentId}
              task={task}
              timeZone={query.data?.timeZone}
              showBot={false}
              onEdit={() => setEditing(task)}
            />
          ))}
        </SettingsGroup>
      )}
      {editing === null ? null : (
        // The editor reads the settings scope: pin it to the bot's environment.
        <SettingsScopeProvider
          search={{ machine: environmentId }}
          onChange={noop}
          singleEnvironment
        >
          <ScheduledTaskEditorDialog
            key={editing === "new" ? "new" : editing.id}
            initialEnvironmentId={environmentId}
            task={editing === "new" ? null : editing}
            initialBot={bot}
            onClose={() => setEditing(null)}
          />
        </SettingsScopeProvider>
      )}
    </div>
  );
}

function MemoryFile(props: {
  environmentId: EnvironmentId;
  botId: BotId;
  path: BotMemoryPath;
  onBack: () => void;
}) {
  const memory = useBotMemory(props.environmentId, props.botId, props.path);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Button variant="ghost-muted" size="compact" onClick={props.onBack}>
          <ArrowLeftIcon />
          <T>Memory</T>
        </Button>
        <span className="min-w-0 truncate text-xs text-muted-foreground">{props.path}</span>
      </div>
      <div className="rounded-xl border bg-card px-4 py-3">
        {memory.data === null ? (
          <Muted>{memory.error ?? <T>Loading…</T>}</Muted>
        ) : (
          <ChatMarkdown text={memory.data} cwd={undefined} parseRawHtml={false} />
        )}
      </div>
    </div>
  );
}

function MemoryTab({
  environmentId,
  botId,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}) {
  const [openPath, setOpenPath] = useState<BotMemoryPath | null>(null);
  const shortDate = useShortDate();
  const index = useBotMemory(environmentId, botId, "MEMORY.md" as BotMemoryPath);
  if (openPath !== null) {
    return (
      <MemoryFile
        environmentId={environmentId}
        botId={botId}
        path={openPath}
        onBack={() => setOpenPath(null)}
      />
    );
  }
  if (index.data === null) {
    return <Muted>{index.error ?? <T>Loading…</T>}</Muted>;
  }
  const entries: ReadonlyArray<MemoryEntry> = parseMemoryIndex(index.data);
  if (entries.length === 0) {
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyTitle>
            <T>No memories yet</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>What this bot learns is kept here between tasks.</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <ul className={CARD_CLASS}>
      {entries.map((entry) => (
        <li key={entry.path}>
          <button
            type="button"
            className={`${ROW_CLASS} w-full cursor-pointer text-left hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none`}
            onClick={() => setOpenPath(entry.path)}
          >
            <span className="min-w-0">
              <span className="block truncate font-medium">{entry.title}</span>
              <span className="block truncate text-xs text-muted-foreground">{entry.path}</span>
            </span>
            {entry.date === null ? null : (
              <span className="shrink-0 text-xs text-muted-foreground">
                {shortDate(entry.date)}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

const MAIL_STATE_VARIANT = {
  sent: "outline",
  waiting: "warning",
  answered: "success",
  held: "warning",
  dropped: "outline",
} as const;

function MailRow({
  entry,
  botName,
  environmentId,
}: {
  readonly entry: Extract<BotActivityEntry, { readonly direction: string }>;
  readonly botName: string;
  readonly environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const shortDateTime = useShortDateTime();
  const { message, state, threadId } = entry;
  const label = {
    "sent:question": gt`Sent a question to ${{ name: botName }}`,
    "sent:handoff": gt`Sent a handoff to ${{ name: botName }}`,
    "sent:reply": gt`Sent a reply to ${{ name: botName }}`,
    "received:question": gt`Received a question from ${{ name: botName }}`,
    "received:handoff": gt`Received a handoff from ${{ name: botName }}`,
    "received:reply": gt`Received a reply from ${{ name: botName }}`,
  }[`${entry.direction}:${entry.kind}`];
  const stateLabel = {
    sent: gt`Sent`,
    waiting: gt`Waiting`,
    answered: entry.kind === "reply" ? gt`Replied` : gt`Answered`,
    held: gt`Waiting for you`,
    dropped: gt`Not delivered`,
  }[state];
  const dropLabel =
    message.dropReason === "loop"
      ? gt`Refused: these bots wrote each other too many messages in an hour. You have nothing to do.`
      : message.dropReason === "recipient-gone"
        ? gt`The bot or the thread it was for no longer exists`
        : message.dropReason === "sender-gone"
          ? gt`The bot or the thread that sent it no longer exists`
          : message.dropReason === "stopped"
            ? gt`You had stopped this exchange`
            : message.dropReason === "other-space"
              ? gt`These two bots are no longer in the same space`
              : null;
  const content = (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="truncate text-xs text-muted-foreground">{label}</span>
      <span className="flex min-w-0 items-center justify-between gap-4">
        <span className="min-w-0 truncate font-medium">{message.subject}</span>
        <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
          <Badge variant={MAIL_STATE_VARIANT[state]} size="control">
            {stateLabel}
          </Badge>
          <span>{shortDateTime(entry.at)}</span>
        </span>
      </span>
      {dropLabel === null ? null : (
        <span className="text-xs text-warning-foreground">{dropLabel}</span>
      )}
    </span>
  );
  if (threadId === null || environmentId === null) {
    return <li className={ROW_CLASS}>{content}</li>;
  }
  return (
    <li>
      <button
        type="button"
        className={`${ROW_CLASS} w-full cursor-pointer text-left hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none`}
        onClick={() =>
          void navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId } })
        }
      >
        {content}
      </button>
    </li>
  );
}

function ActivityFilter<Value extends string>(props: {
  readonly label: string;
  readonly value: Value;
  readonly options: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly onChange: (value: Value) => void;
}) {
  return (
    <ToggleGroup
      aria-label={props.label}
      value={[props.value]}
      onValueChange={(next) => {
        const chosen = props.options.find((option) => option.value === next[0]);
        if (chosen !== undefined) props.onChange(chosen.value);
      }}
    >
      {props.options.map((option) => (
        <Toggle key={option.value} value={option.value}>
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

function ActivityTab(props: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly threads: ReadonlyArray<BotThread>;
}) {
  const gt = useGT();
  const shortDateTime = useShortDateTime();
  const messages = useBotMail(props.environmentId);
  const { entries: environmentBots, loaded } = useEnvironmentBots();
  const bots = environmentBots.flatMap((entry) =>
    entry.environmentId === props.environmentId ? [entry.bot] : [],
  );
  const [direction, setDirection] = useState<ActivityDirection>("all");
  const [kind, setKind] = useState<ActivityKind>("all");
  const entries = botActivityFeed(props.threads, messages, props.bot.id);
  const shown = filterBotActivity(entries, { direction, kind });
  const nameOf = (id: BotId) =>
    bots.find((candidate) => candidate.id === id)?.name ?? (loaded ? gt`a deleted bot` : gt`a bot`);
  if (entries.length === 0) {
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyTitle>
            <T>No activity yet</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>
              Tasks this bot starts and finishes, and its messages with other bots, appear here.
            </T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ActivityFilter
          label={gt`Direction`}
          value={direction}
          onChange={setDirection}
          options={[
            { value: "all", label: gt`All` },
            { value: "sent", label: gt`Sent` },
            { value: "received", label: gt`Received` },
          ]}
        />
        <ActivityFilter
          label={gt`Type`}
          value={kind}
          onChange={setKind}
          options={[
            { value: "all", label: gt`All types` },
            { value: "task", label: gt`Tasks` },
            { value: "question", label: gt`Questions` },
            { value: "handoff", label: gt`Handoffs` },
            { value: "reply", label: gt`Replies` },
          ]}
        />
      </div>
      {shown.length === 0 ? (
        <Muted>
          <T>Nothing matches these filters.</T>
        </Muted>
      ) : (
        <ul className={CARD_CLASS}>
          {shown.map((entry) =>
            entry.kind === "task" ? (
              <li key={entry.key} className={ROW_CLASS}>
                <span className="min-w-0 truncate">
                  <span className="text-muted-foreground">
                    {entry.event.kind === "started" ? <T>Started</T> : <T>Finished</T>}
                  </span>{" "}
                  <span className="font-medium">{entry.event.thread.title}</span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {shortDateTime(entry.at)}
                </span>
              </li>
            ) : (
              <MailRow
                key={entry.key}
                entry={entry}
                botName={nameOf(entry.otherBotId)}
                environmentId={props.environmentId}
              />
            ),
          )}
        </ul>
      )}
    </div>
  );
}

function BotProfile(props: {
  bot: Bot;
  environmentId: EnvironmentId;
  tab: BotProfileTab;
  /** True when the bots span several environments: the header then names this one. */
  showEnvironment: boolean;
}) {
  const { bot, environmentId } = props;
  const environment = useEnvironment(environmentId);
  const folder = useBotDetails(environmentId, bot.id).data?.folder;
  const gt = useGT();
  const navigate = useNavigate();
  const threads = botThreads(useVisibleThreadShells(), environmentId, bot.id);
  const tasks = rootBotThreads(threads);
  const { running } = summarizeBotThreads(tasks);
  const done = splitBotTasks(tasks).done.length;
  const mood = useBotMood(threads);
  const { picture } = bot;
  return (
    <WorkspacePageContainer>
      <div className="flex items-center gap-5">
        {picture.kind === "yunoo" ? (
          <Bouille {...botLookOf(picture)} state={mood} size={80} />
        ) : (
          <BadgedPicture state={mood} size={80}>
            <BotAvatar environmentId={environmentId} bot={bot} className="size-full bg-muted" />
          </BadgedPicture>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate text-2xl font-semibold">{bot.name}</h1>
            {props.showEnvironment ? <BotEnvironmentBadge environmentId={environmentId} /> : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
            {bot.role === "" ? null : <span>{bot.role}</span>}
            {running > 0 ? <span>{gt`${{ count: running }} running`}</span> : null}
            {done > 0 ? (
              <span>
                {gt`${plural(
                  { count: done },
                  {
                    one: part`${{ count: done }} task done`,
                    other: part`${{ count: done }} tasks done`,
                  },
                )}`}
              </span>
            ) : null}
          </div>
          {props.showEnvironment && folder !== undefined ? (
            <div className="truncate text-xs text-muted-foreground">
              {gt`Folder: ${{ folder }} on ${{ label: environment?.label ?? "" }}`}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost-muted"
                  size="icon"
                  aria-label={gt`Bot settings`}
                  onClick={() =>
                    void navigate({
                      to: "/settings/bots/$environmentId/$botId",
                      params: { environmentId, botId: bot.id },
                    })
                  }
                />
              }
            >
              <SettingsIcon />
            </TooltipTrigger>
            <TooltipPopup>{gt`Bot settings`}</TooltipPopup>
          </Tooltip>
          <EditLookButton iconWhenNarrow environmentId={environmentId} bot={bot} />
        </div>
      </div>
      <Tabs.Root defaultValue={props.tab} className="flex flex-col gap-4">
        <Tabs.List className="flex gap-5 border-b" aria-label={gt`Bot sections`}>
          <Tabs.Tab value="profile" className={TAB_CLASS}>
            <T>Profile</T>
          </Tabs.Tab>
          <Tabs.Tab value="tasks" className={TAB_CLASS}>
            <T>Tasks</T>
          </Tabs.Tab>
          <Tabs.Tab value="automations" className={TAB_CLASS}>
            <T>Automations</T>
          </Tabs.Tab>
          <Tabs.Tab value="memory" className={TAB_CLASS}>
            <T>Memory</T>
          </Tabs.Tab>
          <Tabs.Tab value="activity" className={TAB_CLASS}>
            <T>Activity</T>
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="profile" className="outline-none">
          <ProfileTab environmentId={environmentId} bot={bot} />
        </Tabs.Panel>
        <Tabs.Panel value="tasks" className="outline-none">
          <TasksTab threads={tasks} />
        </Tabs.Panel>
        <Tabs.Panel value="automations" className="outline-none">
          <AutomationsTab environmentId={environmentId} bot={bot} />
        </Tabs.Panel>
        <Tabs.Panel value="memory" className="outline-none">
          <MemoryTab environmentId={environmentId} botId={bot.id} />
        </Tabs.Panel>
        <Tabs.Panel value="activity" className="outline-none">
          <ActivityTab bot={bot} environmentId={environmentId} threads={threads} />
        </Tabs.Panel>
      </Tabs.Root>
    </WorkspacePageContainer>
  );
}

export function BotProfilePage({
  environmentId,
  botId,
  tab = "profile",
}: {
  readonly environmentId: string;
  readonly botId: string;
  readonly tab?: BotProfileTab | undefined;
}) {
  const gt = useGT();
  const { entries, loaded } = useEnvironmentBots();
  const found = findEnvironmentBot(entries, environmentId, botId);
  const bot = found?.bot;
  // Its bots leave the list with it and come back when it reconnects, so the page waits for it.
  const disconnected = useDisconnectedEnvironments().find(
    (candidate) => candidate.environmentId === environmentId,
  );
  return (
    <SidebarInset
      {...workspaceAreaProps("bot-profile", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Bot breadcrumb`}>
            <WorkspaceBreadcrumbItem>
              <T>Bots</T>
            </WorkspaceBreadcrumbItem>
            {bot === undefined ? null : (
              <>
                <li aria-hidden="true" className="text-icon-muted">
                  /
                </li>
                <WorkspaceBreadcrumbItem current>{bot.name}</WorkspaceBreadcrumbItem>
              </>
            )}
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          {found !== undefined ? (
            <BotProfile
              key={`${found.environmentId}:${found.bot.id}:${tab}`}
              bot={found.bot}
              environmentId={found.environmentId}
              tab={tab}
              showEnvironment={hasSeveralEnvironments(entries)}
            />
          ) : disconnected !== undefined ? (
            <WorkspacePageContainer>
              <Muted>{gt`${{ label: disconnected.label }} is disconnected.`}</Muted>
            </WorkspacePageContainer>
          ) : loaded ? (
            <BotNotFound />
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}
