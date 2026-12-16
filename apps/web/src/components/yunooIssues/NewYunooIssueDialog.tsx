import type {
  Bot,
  EnvironmentId,
  ProjectId,
  YunooIssueActor,
  YunooIssuePriority,
  YunooIssueStatus,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { yunooIssueEnvironment } from "~/state/yunooIssues";
import type { EnvironmentBot } from "../bots/botAddress.logic";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Textarea } from "../ui/textarea";
import { YunooIssuePriorityIcon, YunooIssueStatusIcon } from "./YunooIssueIcons";
import { useYunooIssueLabels } from "./useYunooIssueLabels";
import {
  YUNOO_ISSUE_PRIORITY_ORDER,
  YUNOO_ISSUE_STATUSES,
  assigneeBots,
  botsOfEnvironment,
  parseLabels,
} from "./yunooIssues.logic";

const UNASSIGNED = "none";
const OWNER = "owner";
const botValue = (bot: Bot) => `bot:${bot.id}`;

export function NewYunooIssueDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The projects of every connected environment: the issue is created in its project's. */
  readonly projects: ReadonlyArray<{
    readonly id: ProjectId;
    readonly title: string;
    readonly environmentId: EnvironmentId;
  }>;
  /** The bots of every connected environment. */
  readonly bots: ReadonlyArray<EnvironmentBot>;
  /** The name of an environment, shown next to its projects when there are several. */
  readonly environmentLabel: (environmentId: EnvironmentId) => string;
  /** Preselected when the page is scoped to a project. */
  readonly projectId: ProjectId | null;
  readonly defaultStatus: YunooIssueStatus;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <NewYunooIssueForm {...props} /> : null}
    </Dialog>
  );
}

function NewYunooIssueForm(props: Parameters<typeof NewYunooIssueDialog>[0]) {
  const gt = useGT();
  const id = useId();
  const labels = useYunooIssueLabels();
  const create = useAtomCommand(yunooIssueEnvironment.create);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<YunooIssueStatus>(props.defaultStatus);
  const [priority, setPriority] = useState<YunooIssuePriority>("none");
  const [assignee, setAssignee] = useState<string>(UNASSIGNED);
  const [labelText, setLabelText] = useState("");
  const [projectId, setProjectId] = useState<ProjectId | null>(
    props.projectId ?? props.projects[0]?.id ?? null,
  );
  const [pending, setPending] = useState(false);

  const project = props.projects.find((candidate) => candidate.id === projectId);
  // Only the bots of the project's environment can take the issue.
  const bots = project === undefined ? [] : botsOfEnvironment(props.bots, project.environmentId);
  const severalEnvironments = props.projects.some(
    (candidate) => candidate.environmentId !== props.projects[0]?.environmentId,
  );
  const projectLabel = (entry: (typeof props.projects)[number]) =>
    severalEnvironments
      ? `${entry.title} · ${props.environmentLabel(entry.environmentId)}`
      : entry.title;
  const { inProject, others } = assigneeBots(bots, projectId);
  const assigneeItems: Record<string, string> = {
    [UNASSIGNED]: gt`Unassigned`,
    ...Object.fromEntries(bots.map((bot) => [botValue(bot), bot.name])),
    [OWNER]: gt`Me`,
  };
  const botGroup = (label: string, bots: ReadonlyArray<Bot>) =>
    bots.length === 0 ? null : (
      <SelectGroup>
        <SelectGroupLabel>{label}</SelectGroupLabel>
        {bots.map((bot) => (
          <SelectItem key={bot.id} value={botValue(bot)}>
            {bot.name}
          </SelectItem>
        ))}
      </SelectGroup>
    );
  const toActor = (value: string): YunooIssueActor | null => {
    if (value === OWNER) return { type: "owner" };
    const bot = bots.find((candidate) => botValue(candidate) === value);
    return bot === undefined ? null : { type: "bot", botId: bot.id };
  };
  const projectItems = Object.fromEntries(
    props.projects.map((entry) => [entry.id, projectLabel(entry)]),
  );

  return (
    <DialogPopup className="sm:max-w-xl">
      <form
        className="flex min-h-0 flex-col"
        onSubmit={async (event) => {
          event.preventDefault();
          if (project === undefined || pending) return;
          setPending(true);
          const result = await create({
            environmentId: project.environmentId,
            input: {
              projectId: project.id,
              title: title.trim(),
              description,
              status,
              priority,
              assignee: toActor(assignee),
              labels: parseLabels(labelText),
            },
          });
          setPending(false);
          if (result._tag === "Success") props.onOpenChange(false);
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <T>New issue</T>
          </DialogTitle>
          <DialogDescription>
            <T>The issue is kept by Yunoo, and a bot can pick it up.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <Input
              autoFocus
              required
              maxLength={300}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={gt`Issue title`}
              aria-label={gt`Title`}
            />
            <Textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={gt`Add a description…`}
              aria-label={gt`Description`}
              className="min-h-24"
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Label className="flex min-w-0 flex-col items-stretch" htmlFor={`${id}-status`}>
                <T>Status</T>
                <Select
                  value={status}
                  items={labels.status}
                  onValueChange={(value) => {
                    const next = YUNOO_ISSUE_STATUSES.find((entry) => entry === value);
                    if (next !== undefined) setStatus(next);
                  }}
                >
                  <SelectTrigger id={`${id}-status`} className="min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {YUNOO_ISSUE_STATUSES.map((entry) => (
                      <SelectItem key={entry} value={entry}>
                        <span className="flex items-center gap-2">
                          <YunooIssueStatusIcon status={entry} />
                          {labels.status[entry]}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Label>
              <Label className="flex min-w-0 flex-col items-stretch" htmlFor={`${id}-priority`}>
                <T>Priority</T>
                <Select
                  value={priority}
                  items={labels.priority}
                  onValueChange={(value) => {
                    const next = YUNOO_ISSUE_PRIORITY_ORDER.find((entry) => entry === value);
                    if (next !== undefined) setPriority(next);
                  }}
                >
                  <SelectTrigger id={`${id}-priority`} className="min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {YUNOO_ISSUE_PRIORITY_ORDER.map((entry) => (
                      <SelectItem key={entry} value={entry}>
                        <span className="flex items-center gap-2">
                          <YunooIssuePriorityIcon priority={entry} />
                          {labels.priority[entry]}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Label>
              <Label className="flex min-w-0 flex-col items-stretch" htmlFor={`${id}-assignee`}>
                <T>Assignee</T>
                <Select
                  value={assignee}
                  items={assigneeItems}
                  onValueChange={(value) => {
                    if (typeof value === "string") setAssignee(value);
                  }}
                >
                  <SelectTrigger id={`${id}-assignee`} className="min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={UNASSIGNED}>{assigneeItems[UNASSIGNED]}</SelectItem>
                    {botGroup(gt`Bots on this project`, inProject)}
                    {botGroup(gt`Other bots, added to the project`, others)}
                    <SelectItem value={OWNER}>{assigneeItems[OWNER]}</SelectItem>
                  </SelectPopup>
                </Select>
              </Label>
              <Label className="flex min-w-0 flex-col items-stretch" htmlFor={`${id}-project`}>
                <T>Project</T>
                <Select
                  value={projectId}
                  items={projectItems}
                  onValueChange={(value) => {
                    const next = props.projects.find((candidate) => candidate.id === value);
                    if (next === undefined) return;
                    setProjectId(next.id);
                    // A bot that does not exist on the other environment is no longer assigned.
                    const nextBots = botsOfEnvironment(props.bots, next.environmentId);
                    if (!nextBots.some((bot) => botValue(bot) === assignee) && assignee !== OWNER) {
                      setAssignee(UNASSIGNED);
                    }
                  }}
                >
                  <SelectTrigger id={`${id}-project`} className="min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {props.projects.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {projectLabel(entry)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Label>
            </div>
            <Label className="flex min-w-0 flex-col items-stretch" htmlFor={`${id}-labels`}>
              <T>Labels</T>
              <Input
                id={`${id}-labels`}
                value={labelText}
                onChange={(event) => setLabelText(event.target.value)}
                placeholder={gt`bug, ui`}
              />
            </Label>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" disabled={title.trim() === "" || project === undefined || pending}>
            <T>Create issue</T>
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
