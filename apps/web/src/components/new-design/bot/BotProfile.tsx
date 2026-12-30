import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import type { Bot, BotMemoryPath, EnvironmentId, ScheduledTask } from "@yunoo/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { ClockIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import type { useBotDetails, useBotMemory } from "~/state/bots";
import { keyOf, TriggerGlyph, useAutomationLine } from "../../automations/AutomationsPage";
import { AutomationsUnread } from "../../automations/AutomationsUnread";
import { BotAutomationEditor } from "../../bots/BotAutomationEditor";
import { type BotProfileTab, type MemoryEntry } from "../../bots/botProfile.logic";
import { type useBotAutomations, useCanAddBotAutomation } from "../../bots/useBotAutomations";
import { useBotSettings } from "../../settings/BotSettingsPanel";
import { scheduleLabel } from "../../settings/scheduledTasksSettings.logic";
import { ThreadDot, useThreadDot } from "../../ThreadDot";
import { Block, BlockAction, BlockEmpty, FramedList, FramedRow } from "./Block";
import { BotInstructions } from "./BotInstructions";
import { BotSettingsList } from "./BotSettingsList";

const SHOWN = 3;

/** "12 December": the day alone, and its year once it is another one. */
export function useDayText() {
  const locale = useLocale();
  return (iso: string) => {
    // A plain day is read as midnight UTC, which is the day before in the Americas.
    const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00` : iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString(locale, {
      day: "numeric",
      month: "long",
      ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
    });
  };
}

/** "2 min", kept right as time goes. */
export function ShortTime({ at }: { readonly at: string }) {
  const time = useRelativeTimeState(at);
  return time.status === "relative" ? time.value : null;
}

/** When a scheduled task runs, in words. */
export function useScheduleText(timeZone: string | undefined) {
  const messages = useMessages();
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (task: ScheduledTask) =>
    scheduleLabel(task.schedule, timestampFormat, timeZone, task.nextRunAt, messages, locale);
}

function ThreadRow({ thread }: { readonly thread: BotThread }) {
  const navigate = useNavigate();
  const { state, label } = useThreadDot(thread);
  return (
    <FramedRow
      icon={<ThreadDot state={state} label={label} />}
      end={<ShortTime at={thread.updatedAt} />}
      onClick={() =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: thread.environmentId, threadId: thread.id },
        })
      }
    >
      {thread.title}
    </FramedRow>
  );
}

const LINE_ICON_CLASS = "flex shrink-0 text-nd-text-muted [&_svg]:size-4";

type ReadAutomations = Extract<ReturnType<typeof useBotAutomations>, { readonly state: "ready" }>;

function AutomationLine(props: {
  readonly entry: EnvironmentAutomation;
  readonly read: ReadAutomations;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const line = useAutomationLine();
  const scheduleText = useScheduleText(props.read.timeZone);
  const { automation, environmentId } = props.entry;
  const task = props.read.allTasks.find((each) => each.id === automation.task);
  const approval = props.read.waiting.get(keyOf(props.entry));
  const isPaused = !automation.enabled && automation.publishedVersion !== null;
  return (
    <FramedRow
      icon={
        <span aria-hidden className={LINE_ICON_CLASS}>
          <TriggerGlyph trigger={automation.trigger} service={automation.triggerService} />
        </span>
      }
      end={
        isPaused
          ? gt`Paused`
          : task !== undefined && approval === undefined
            ? scheduleText(task)
            : line(automation, approval, null)
      }
      onClick={() =>
        void navigate({
          to: "/automations/$environmentId/$automationId",
          params: { environmentId, automationId: automation.id },
        })
      }
    >
      {automation.name}
    </FramedRow>
  );
}

function TaskLine(props: {
  readonly task: ScheduledTask;
  readonly read: ReadAutomations;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const scheduleText = useScheduleText(props.read.timeZone);
  return (
    <FramedRow
      icon={<ClockIcon aria-hidden className="size-4 shrink-0 text-nd-text-muted" />}
      end={props.task.enabled ? scheduleText(props.task) : gt`Paused`}
      onClick={props.onOpen}
    >
      {props.task.title}
    </FramedRow>
  );
}

function ProfileAutomations(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly read: ReturnType<typeof useBotAutomations>;
  readonly onAll: () => void;
}) {
  const gt = useGT();
  const { bot, environmentId, read } = props;
  const [editing, setEditing] = useState<ScheduledTask | "new" | null>(null);
  const { canCreate, hasProject } = useCanAddBotAutomation(environmentId, bot);
  if (read.state === "loading" || read.state === "disconnected") return null;
  const count = read.state === "ready" ? read.automations.length + read.tasks.length : 0;
  return (
    <Block
      title={gt({ context: "a bot's own, on its page" })`Their automations`}
      action={
        <>
          {count > SHOWN ? <BlockAction onClick={props.onAll}>{gt`See all`}</BlockAction> : null}
          {canCreate && hasProject && read.state === "ready" ? (
            <BlockAction onClick={() => setEditing("new")}>{gt`Add`}</BlockAction>
          ) : null}
        </>
      }
    >
      {read.state === "failed" ? (
        <BlockEmpty>{read.error}</BlockEmpty>
      ) : (
        <>
          {read.failed === undefined ? null : (
            <div className="mb-2">
              <AutomationsUnread environmentId={environmentId} isListed={read.failed.isListed} />
            </div>
          )}
          {count > 0 ? (
            <FramedList>
              {read.automations.slice(0, SHOWN).map((entry) => (
                <AutomationLine key={keyOf(entry)} entry={entry} read={read} />
              ))}
              {read.tasks.slice(0, Math.max(0, SHOWN - read.automations.length)).map((task) => (
                <TaskLine
                  key={task.id}
                  task={task}
                  read={read}
                  onOpen={canCreate ? () => setEditing(task) : props.onAll}
                />
              ))}
            </FramedList>
          ) : read.failed === undefined ? (
            <BlockEmpty>
              {hasProject
                ? gt`${{ name: bot.name }} has no automations yet. Ask ${{ name: bot.name }} to schedule something.`
                : gt`${{ name: bot.name }} has no automations yet. Add a project to ${{ name: bot.name }} first.`}
            </BlockEmpty>
          ) : null}
        </>
      )}
      {editing === null ? null : (
        <BotAutomationEditor
          environmentId={environmentId}
          bot={bot}
          editing={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Block>
  );
}

/** A bot at a glance: what it does and remembers, then how it works. */
export function BotProfile(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly canEdit: boolean;
  /** Latest first. */
  readonly threads: ReadonlyArray<BotThread>;
  readonly automations: ReturnType<typeof useBotAutomations>;
  readonly memory: ReturnType<typeof useBotMemory>;
  /** Latest first. */
  readonly notes: ReadonlyArray<MemoryEntry>;
  readonly details: ReturnType<typeof useBotDetails>;
  readonly onTab: (tab: BotProfileTab, note?: BotMemoryPath) => void;
}) {
  const gt = useGT();
  const dayText = useDayText();
  const { automations, bot, details, environmentId, memory, notes, onTab, threads } = props;
  const settings = useBotSettings(environmentId, bot);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_17rem] gap-x-10 max-xl:grid-cols-[minmax(0,1fr)_15rem] max-xl:gap-x-7 max-lg:grid-cols-1">
      <div className="min-w-0">
        <Block
          title={gt({ context: "a bot's own, on its page" })`Their threads`}
          action={
            threads.length > SHOWN ? (
              <BlockAction onClick={() => onTab("tasks")}>{gt`See all`}</BlockAction>
            ) : undefined
          }
        >
          {threads.length === 0 ? (
            <BlockEmpty>{gt`${{ name: bot.name }} has no thread yet.`}</BlockEmpty>
          ) : (
            <FramedList>
              {threads.slice(0, SHOWN).map((thread) => (
                <ThreadRow key={thread.id} thread={thread} />
              ))}
            </FramedList>
          )}
        </Block>
        <ProfileAutomations
          environmentId={environmentId}
          bot={bot}
          read={automations}
          onAll={() => onTab("automations")}
        />
        {/* Each part waits for the one above it, so that none moves once shown. */}
        {automations.state === "loading" || (memory.data === null && !memory.error) ? null : (
          <Block
            title={gt`What they remember`}
            action={
              notes.length > SHOWN ? (
                <BlockAction onClick={() => onTab("memory")}>{gt`See all`}</BlockAction>
              ) : undefined
            }
          >
            {memory.data === null ? (
              <BlockEmpty>{memory.error}</BlockEmpty>
            ) : notes.length === 0 ? (
              <BlockEmpty>{gt`What ${{ name: bot.name }} learns is kept here between threads.`}</BlockEmpty>
            ) : (
              <FramedList>
                {notes.slice(0, SHOWN).map((note) => (
                  <FramedRow
                    key={note.path}
                    end={note.date === null ? null : dayText(note.date)}
                    onClick={() => onTab("memory", note.path)}
                  >
                    {note.title}
                  </FramedRow>
                ))}
              </FramedList>
            )}
          </Block>
        )}
      </div>
      <div className="min-w-0">
        {details.data === null ? (
          details.error ? (
            <Block
              title={gt({
                context: "what a bot is told about its work, on its page",
              })`Instructions`}
            >
              <BlockEmpty>{details.error}</BlockEmpty>
            </Block>
          ) : null
        ) : (
          <BotInstructions
            environmentId={environmentId}
            bot={bot}
            instructions={details.data.instructions}
            canEdit={props.canEdit}
            save={settings.save}
          />
        )}
        {details.data === null && !details.error ? null : (
          <BotSettingsList
            environmentId={environmentId}
            bot={bot}
            folder={details.data?.folder ?? null}
            settings={settings}
          />
        )}
      </div>
    </div>
  );
}
