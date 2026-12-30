import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import { automationHold } from "@yunoo/client-runtime/state/automations-by-bot";
import type { Bot, EnvironmentId, ScheduledTask } from "@yunoo/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ClockIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useAutomationWaits, type WaitingApproval } from "~/state/automations";
import { useProject } from "~/state/entities";
import {
  AutomationAnswer,
  keyOf,
  TriggerGlyph,
  useAutomationLine,
  useHoldText,
} from "../../automations/AutomationsPage";
import { AutomationsUnread } from "../../automations/AutomationsUnread";
import { BotAutomationEditor } from "../../bots/BotAutomationEditor";
import { type useBotAutomations, useCanAddBotAutomation } from "../../bots/useBotAutomations";
import {
  ScheduledTaskControl,
  ScheduledTaskMarks,
  ScheduledTaskNext,
} from "../../settings/ScheduledTasksSettings";
import { EmptyState } from "../EmptyState";
import { PageButton } from "../PageButton";
import { FramedItem, FramedList, LINE_ICON_CLASS } from "./Block";
import { useScheduleText } from "./botTimes";

function AutomationItem(props: {
  readonly entry: EnvironmentAutomation;
  readonly approval: WaitingApproval | undefined;
}) {
  const navigate = useNavigate();
  const line = useAutomationLine();
  const holdText = useHoldText(props.entry);
  const hold = automationHold(props.entry, useAutomationWaits());
  const { automation, environmentId } = props.entry;
  return (
    <FramedItem
      icon={
        <span aria-hidden className={LINE_ICON_CLASS}>
          <TriggerGlyph trigger={automation.trigger} service={automation.triggerService} />
        </span>
      }
      title={automation.name}
      description={line(
        automation,
        props.approval,
        hold === null || hold.by === "approval" ? null : holdText(hold),
      )}
      end={<AutomationAnswer entry={props.entry} approval={props.approval} />}
      onOpen={() =>
        void navigate({
          to: "/automations/$environmentId/$automationId",
          params: { environmentId, automationId: automation.id },
        })
      }
    />
  );
}

function TaskItem(props: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
  readonly timeZone: string | undefined;
  readonly canEdit: boolean;
  readonly onEdit: () => void;
}) {
  const { environmentId, task } = props;
  const scheduleText = useScheduleText(props.timeZone);
  const project = useProject(scopeProjectRef(environmentId, task.projectId));
  return (
    <FramedItem
      icon={<ClockIcon aria-hidden className="size-4 shrink-0 text-nd-text-muted" />}
      title={task.title}
      description={
        <>
          <span>
            <ScheduledTaskNext task={task} />
          </span>
          <ScheduledTaskMarks environmentId={environmentId} task={task} />
        </>
      }
      end={
        <>
          <span className="flex max-w-60 gap-3 max-md:hidden">
            {project === null || project.isScratch ? null : (
              <span className="truncate">{project.title}</span>
            )}
            <span className="shrink-0">{scheduleText(task)}</span>
          </span>
          <ScheduledTaskControl environmentId={environmentId} task={task} onEdit={props.onEdit} />
        </>
      }
      onOpen={props.canEdit ? props.onEdit : undefined}
    />
  );
}

/** What a bot does without being asked: its automations, then its scheduled tasks. */
export function BotAutomations(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly read: ReturnType<typeof useBotAutomations>;
}) {
  const gt = useGT();
  const { bot, environmentId, read } = props;
  const [editing, setEditing] = useState<ScheduledTask | "new" | null>(null);
  const { canCreate, hasProject } = useCanAddBotAutomation(environmentId, bot);
  if (read.state === "loading") return null;
  if (read.state === "disconnected") {
    return <EmptyState title={gt`${{ label: read.label }} is disconnected.`} />;
  }
  if (read.state === "failed") return <EmptyState title={read.error} />;
  const { automations, failed, tasks, timeZone, waiting } = read;
  const add =
    canCreate && hasProject ? (
      <PageButton onClick={() => setEditing("new")}>
        <PlusIcon aria-hidden />
        {gt`New automation`}
      </PageButton>
    ) : null;
  const isEmpty = automations.length + tasks.length === 0;
  return (
    <>
      {failed === undefined ? null : (
        <div className="mb-4">
          <AutomationsUnread environmentId={environmentId} isListed={failed.isListed} />
        </div>
      )}
      {isEmpty && failed === undefined ? (
        <EmptyState
          title={gt`${{ name: bot.name }} has no automation yet`}
          description={
            hasProject
              ? gt`Ask ${{ name: bot.name }} to schedule something.`
              : gt`Add a project to ${{ name: bot.name }} first.`
          }
          action={add}
        />
      ) : (
        <>
          <div className="mb-5 flex items-center justify-between gap-3">
            <p className="min-w-0 text-nd-text-muted">
              {gt`What ${{ name: bot.name }} does without being asked.`}
              {hasProject ? null : <> {gt`Add a project to ${{ name: bot.name }} first.`}</>}
            </p>
            {add}
          </div>
          {isEmpty ? null : (
            <FramedList>
              {automations.map((entry) => (
                <AutomationItem
                  key={keyOf(entry)}
                  entry={entry}
                  approval={waiting.get(keyOf(entry))}
                />
              ))}
              {tasks.map((task) => (
                <TaskItem
                  key={task.id}
                  environmentId={environmentId}
                  task={task}
                  timeZone={timeZone}
                  canEdit={canCreate}
                  onEdit={() => setEditing(task)}
                />
              ))}
            </FramedList>
          )}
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
    </>
  );
}
