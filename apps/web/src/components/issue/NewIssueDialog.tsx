import type {
  Bot,
  EnvironmentId,
  IssuePriority,
  ProjectId,
  YunooIssueActor,
  YunooIssuePriority,
  YunooIssueStatus,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  Maximize2Icon,
  Minimize2Icon,
  TagIcon,
  UserIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { yunooIssueEnvironment } from "~/state/yunooIssues";
import { StillBotAvatar } from "../bots/BotAvatar";
import { YunooMark } from "../YunooMark";
import type { EnvironmentBot } from "../bots/botAddress.logic";
import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogPopup, DialogTitle } from "../ui/dialog";
import { Group } from "../ui/group";
import { Kbd } from "../ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuShortcut, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { YunooIssuePriorityIcon, YunooIssueStatusIcon } from "../yunooIssues/YunooIssueIcons";
import { useYunooIssueLabels } from "../yunooIssues/useYunooIssueLabels";
import {
  YUNOO_ISSUE_PRIORITY_ORDER,
  YUNOO_ISSUE_STATUSES,
  assigneeBots,
  parseLabels,
} from "@yunoo/client-runtime/yunoo-issues";
import { botsOfEnvironment } from "../yunooIssues/yunooIssues.logic";
import { issueStatePresentation, issueTrackerPresentation } from "./issuePresentation";
import { ChoicePill, LabelsPill, TypedLabelsPill, type ChoiceGroup } from "./NewIssuePills";
import {
  YUNOO_DESTINATION,
  chosenDestination,
  trackerDestinationKey,
  type TrackerDestination,
} from "@yunoo/client-runtime/new-issue-destinations";

// Sentinels no tracker can produce: a state is a name and an assignee a login, neither starts with "@@".
const UNASSIGNED = "@@unassigned";
const OWNER = "owner";
const botValue = (bot: Bot) => `bot:${bot.id}`;
const NO_STATE = "@@default-state";

/** What a tracker takes beside the title and the description; reset when the destination changes. */
interface TrackerPicks {
  readonly state: string;
  readonly priority: IssuePriority;
  readonly assignee: string;
  readonly labels: ReadonlyArray<string>;
}
const NO_TRACKER_PICKS: TrackerPicks = {
  state: NO_STATE,
  priority: "none",
  assignee: UNASSIGNED,
  labels: [],
};

export function NewIssueDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The projects of every connected environment: a Yunoo issue is created in its project's. */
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
  /** The tracker scopes the list reads that can file an issue. */
  readonly trackers: ReadonlyArray<TrackerDestination>;
  /** The trackers have not all answered yet, so the last destination may not be offered yet. */
  readonly trackersPending: boolean;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <NewIssueForm {...props} /> : null}
    </Dialog>
  );
}

function NewIssueForm(props: Parameters<typeof NewIssueDialog>[0]) {
  const gt = useGT();
  const names = useYunooIssueLabels();
  const titleRef = useRef<HTMLInputElement>(null);
  const createYunoo = useAtomCommand(yunooIssueEnvironment.create);
  const createInTracker = useAtomCommand(issueEnvironment.create);
  const [lastDestination, rememberDestination] = useLocalStorage(
    "yunoo.issues.newIssueDestination",
    YUNOO_DESTINATION,
    Schema.String,
  );
  const [destinationKey, setDestinationKey] = useState(lastDestination);
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");

  const destination = chosenDestination(destinationKey, props.projects.length > 0, props.trackers);
  // The chosen destination is a tracker that is not offered: still loading, or it failed. Never
  // fall back to Yunoo silently, or Create would file the issue in the wrong place.
  const unresolved =
    destinationKey !== YUNOO_DESTINATION &&
    !props.trackers.some((entry) => trackerDestinationKey(entry) === destinationKey);
  const unresolvedName = issueTrackerPresentation(destinationKey.split("|")[1] ?? "").providerName;
  const tracker = destination === null || destination === YUNOO_DESTINATION ? null : destination;

  // Yunoo's own properties.
  const [status, setStatus] = useState<YunooIssueStatus>(props.defaultStatus);
  const [priority, setPriority] = useState<YunooIssuePriority>("none");
  const [assignee, setAssignee] = useState<string>(UNASSIGNED);
  const [labelText, setLabelText] = useState("");
  const [projectId, setProjectId] = useState<ProjectId | null>(
    props.projectId ?? props.projects[0]?.id ?? null,
  );
  // A tracker's.
  const [picks, setPicks] = useState(NO_TRACKER_PICKS);
  const candidates = useEnvironmentQuery(
    tracker === null
      ? null
      : issueEnvironment.candidates({ environmentId: tracker.environmentId, input: tracker.input }),
  ).data;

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
  const toActor = (value: string): YunooIssueActor | null => {
    if (value === OWNER) return { type: "owner" };
    const bot = bots.find((candidate) => botValue(candidate) === value);
    return bot === undefined ? null : { type: "bot", botId: bot.id };
  };

  const trackerLabel = (entry: TrackerDestination) =>
    `${issueTrackerPresentation(entry.input.tracker).providerName} · ${entry.input.scope}`;
  const destinationGroups: ReadonlyArray<ChoiceGroup> = [
    {
      choices: [
        ...(props.projects.length > 0
          ? [{ value: YUNOO_DESTINATION, label: "Yunoo", icon: <YunooMark className="size-4" /> }]
          : []),
        ...props.trackers.map((entry) => {
          const { Icon } = issueTrackerPresentation(entry.input.tracker);
          return {
            value: trackerDestinationKey(entry),
            label: trackerLabel(entry),
            icon: <Icon aria-hidden className="size-4" />,
          };
        }),
      ],
    },
  ];
  const selectedDestinationKey = unresolved
    ? destinationKey
    : tracker === null
      ? YUNOO_DESTINATION
      : trackerDestinationKey(tracker);
  const changeDestination = (key: string) => {
    setDestinationKey(key);
    setPicks(NO_TRACKER_PICKS);
  };

  const priorityChoice = (entry: YunooIssuePriority) => ({
    value: entry,
    label: names.priority[entry],
    icon: <YunooIssuePriorityIcon priority={entry} />,
  });
  const trackerStates = candidates?.states ?? [];
  const trackerAssignees = candidates?.assignees ?? [];
  const assigneeChoice = (bot: Bot) => ({
    value: botValue(bot),
    label: bot.name,
    icon: <StillBotAvatar environmentId={project?.environmentId ?? null} bot={bot} size={16} />,
  });
  const unassigned = { value: UNASSIGNED, label: gt`Unassigned`, icon: <UserIcon /> };

  const submit = async (another: boolean) => {
    const text = title.trim();
    if (text === "" || pending || unresolved) return;
    if (tracker === null && project === undefined) return;
    setPending(true);
    let created = false;
    if (tracker === null && project !== undefined) {
      const result = await createYunoo({
        environmentId: project.environmentId,
        input: {
          projectId: project.id,
          title: text,
          description,
          status,
          priority,
          assignee: toActor(assignee),
          labels: parseLabels(labelText),
        },
      });
      created = result._tag === "Success";
    } else if (tracker !== null) {
      const result = await createInTracker({
        environmentId: tracker.environmentId,
        input: {
          ...tracker.input,
          title: text,
          body: description,
          labels: picks.labels,
          assignees: picks.assignee === UNASSIGNED ? [] : [picks.assignee],
          ...(picks.state === NO_STATE || tracker.capabilities.createState !== true
            ? {}
            : { state: picks.state }),
          ...(picks.priority === "none" || tracker.capabilities.createPriority !== true
            ? {}
            : { priority: picks.priority }),
        },
      });
      created = result._tag === "Success";
      if (result._tag === "Success") {
        refreshIssueLists(tracker.environmentId);
        toastManager.add({
          type: "success",
          title: gt`Issue created`,
          description: result.value.displayKey,
        });
      }
    }
    setPending(false);
    if (!created) return;
    rememberDestination(selectedDestinationKey);
    if (!another) {
      props.onOpenChange(false);
      return;
    }
    setTitle("");
    setDescription("");
    titleRef.current?.focus();
  };
  const canCreate =
    title.trim() !== "" && !pending && !unresolved && (tracker !== null || project !== undefined);

  return (
    <DialogPopup
      showCloseButton={false}
      className={cn(
        "sm:max-w-3xl",
        expanded && "sm:h-[85dvh] sm:max-w-5xl",
        !expanded && "sm:min-h-96",
      )}
    >
      <form
        className="flex min-h-0 flex-1 flex-col gap-3 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
          event.preventDefault();
          void submit(event.shiftKey);
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <DialogTitle className="sr-only">
            <T>New issue</T>
          </DialogTitle>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={expanded ? gt`Shrink` : gt`Expand`}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
            </Button>
            <DialogClose
              aria-label={gt({ context: "button, closes the dialog" })`Close`}
              render={<Button type="button" variant="ghost" size="icon-sm" />}
            >
              <XIcon />
            </DialogClose>
          </div>
        </div>
        <input
          ref={titleRef}
          autoFocus
          maxLength={1024}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={gt`Issue title`}
          aria-label={gt`Title`}
          className="w-full bg-transparent text-xl font-semibold outline-none placeholder:text-placeholder"
        />
        <textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder={gt`Add a description…`}
          aria-label={gt`Description`}
          className="min-h-40 flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-placeholder"
        />
        <div className="flex items-end justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <ChoicePill
              ariaLabel={gt`Destination`}
              value={selectedDestinationKey}
              placeholder={
                unresolved
                  ? props.trackersPending
                    ? gt`Loading…`
                    : gt`${{ name: unresolvedName }} unavailable`
                  : gt`Destination`
              }
              groups={destinationGroups}
              onChange={changeDestination}
            />
            {unresolved ? null : tracker === null ? (
              <>
                <ChoicePill
                  ariaLabel={gt`Status`}
                  value={status}
                  placeholder={gt`Status`}
                  groups={[
                    {
                      choices: YUNOO_ISSUE_STATUSES.map((entry) => ({
                        value: entry,
                        label: names.status[entry],
                        icon: <YunooIssueStatusIcon status={entry} />,
                      })),
                    },
                  ]}
                  onChange={(value) => {
                    const next = YUNOO_ISSUE_STATUSES.find((entry) => entry === value);
                    if (next !== undefined) setStatus(next);
                  }}
                />
                <ChoicePill
                  ariaLabel={gt`Priority`}
                  value={priority}
                  placeholder={gt`Priority`}
                  groups={[{ choices: YUNOO_ISSUE_PRIORITY_ORDER.map(priorityChoice) }]}
                  onChange={(value) => {
                    const next = YUNOO_ISSUE_PRIORITY_ORDER.find((entry) => entry === value);
                    if (next !== undefined) setPriority(next);
                  }}
                />
                <ChoicePill
                  ariaLabel={gt`Assignee`}
                  value={assignee}
                  placeholder={gt`Assignee`}
                  icon={<UserIcon />}
                  groups={[
                    { choices: [unassigned] },
                    ...(inProject.length === 0
                      ? []
                      : [
                          {
                            label: gt`Bots on this project`,
                            choices: inProject.map(assigneeChoice),
                          },
                        ]),
                    ...(others.length === 0
                      ? []
                      : [
                          {
                            label: gt`Other bots, added to the project`,
                            choices: others.map(assigneeChoice),
                          },
                        ]),
                    { choices: [{ value: OWNER, label: gt`Me`, icon: <UserIcon /> }] },
                  ]}
                  onChange={setAssignee}
                />
                <ChoicePill
                  ariaLabel={gt`Project`}
                  value={projectId ?? ""}
                  placeholder={gt`Project`}
                  groups={[
                    {
                      choices: props.projects.map((entry) => ({
                        value: entry.id,
                        label: projectLabel(entry),
                      })),
                    },
                  ]}
                  onChange={(value) => {
                    const next = props.projects.find((candidate) => candidate.id === value);
                    if (next === undefined) return;
                    setProjectId(next.id);
                    // A bot that does not exist on the other environment is no longer assigned.
                    const nextBots = botsOfEnvironment(props.bots, next.environmentId);
                    if (!nextBots.some((bot) => botValue(bot) === assignee) && assignee !== OWNER) {
                      setAssignee(UNASSIGNED);
                    }
                  }}
                />
                <TypedLabelsPill
                  ariaLabel={gt`Labels`}
                  placeholder={gt`Labels`}
                  inputPlaceholder={gt`bug, ui`}
                  icon={<TagIcon />}
                  value={labelText}
                  onChange={setLabelText}
                />
              </>
            ) : (
              <>
                {tracker.capabilities.createState === true && trackerStates.length > 0 ? (
                  <ChoicePill
                    ariaLabel={gt`Status`}
                    value={picks.state}
                    placeholder={gt`Status`}
                    groups={[
                      {
                        choices: [
                          { value: NO_STATE, label: gt`Default status` },
                          ...trackerStates.map((state) => {
                            const { Icon, toneClassName } = issueStatePresentation(state);
                            return {
                              value: state.name,
                              label: state.name,
                              icon: <Icon aria-hidden className={cn("size-4", toneClassName)} />,
                            };
                          }),
                        ],
                      },
                    ]}
                    onChange={(state) => setPicks((current) => ({ ...current, state }))}
                  />
                ) : null}
                {tracker.capabilities.createPriority === true ? (
                  <ChoicePill
                    ariaLabel={gt`Priority`}
                    value={picks.priority}
                    placeholder={gt`Priority`}
                    groups={[{ choices: YUNOO_ISSUE_PRIORITY_ORDER.map(priorityChoice) }]}
                    onChange={(value) => {
                      const next = YUNOO_ISSUE_PRIORITY_ORDER.find((entry) => entry === value);
                      if (next !== undefined)
                        setPicks((current) => ({ ...current, priority: next }));
                    }}
                  />
                ) : null}
                {tracker.capabilities.assignees && trackerAssignees.length > 0 ? (
                  <ChoicePill
                    ariaLabel={gt`Assignee`}
                    value={picks.assignee}
                    placeholder={gt`Assignee`}
                    icon={<UserIcon />}
                    groups={[
                      {
                        choices: [
                          unassigned,
                          ...trackerAssignees.map((actor) => ({
                            value: actor.login,
                            label: actor.name ?? actor.login,
                          })),
                        ],
                      },
                    ]}
                    onChange={(assignee) => setPicks((current) => ({ ...current, assignee }))}
                  />
                ) : null}
                {tracker.capabilities.labels && (candidates?.labels.length ?? 0) > 0 ? (
                  <LabelsPill
                    ariaLabel={gt`Labels`}
                    placeholder={gt`Labels`}
                    icon={<TagIcon />}
                    options={(candidates?.labels ?? []).map((label) => label.name)}
                    value={picks.labels}
                    onChange={(labels) => setPicks((current) => ({ ...current, labels }))}
                  />
                ) : null}
              </>
            )}
          </div>
          <Group className="shrink-0">
            <Button type="submit" disabled={!canCreate}>
              <T>Create issue</T>
            </Button>
            <Menu>
              <MenuTrigger
                aria-label={gt`More ways to create`}
                disabled={!canCreate}
                render={<Button type="button" size="icon" />}
              >
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => void submit(true)}>
                  <T>Create and create another</T>
                  <MenuShortcut>
                    <Kbd>⇧⌘↵</Kbd>
                  </MenuShortcut>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </Group>
        </div>
      </form>
    </DialogPopup>
  );
}
