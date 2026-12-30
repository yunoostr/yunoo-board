import { useAtom, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { holdIssuePages, issueFilterScopes } from "@yunoo/client-runtime/issue-list";
import { trackerIssueStatus } from "@yunoo/client-runtime/list-groups";
import {
  creatableTrackerScopes,
  trackerDestinationKey,
  type TrackerDestination,
} from "@yunoo/client-runtime/new-issue-destinations";
import { YUNOO_ISSUE_STATUSES } from "@yunoo/client-runtime/yunoo-issues";
import type { IssuePriority, YunooIssueActor, YunooIssueStatus } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View, type TextInputInstance } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { issueCommandError } from "../../features/issues/issuePresentation";
import { useProjects } from "../../state/entities";
import { issueEnvironment, refreshIssueLists, useIssueList } from "../../state/issues";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceState } from "../../state/workspace";
import { useEnvironmentYunooIssues, yunooIssueEnvironment } from "../../state/yunooIssues";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdPageActions, NdPill } from "../NdPill";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { ChoiceRow, type ChoiceGroup } from "./ChoiceRow";
import { ActorRow, IssueTextFields, issueTrackerName, PriorityRow } from "./issueFields";
import { IssueStatusIcon, useIssueStatusLabels } from "./IssueParts";
import { TypedLabelsRow } from "./TypedLabelsRow";

/** What was typed, kept until the issue is created: leaving the page by accident loses nothing. */
const draftAtom = Atom.make({ title: "", description: "", destination: "" }).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-new-issue-draft"),
);

/** The projects Yunoo can keep an issue of. */
function useYunooProjects() {
  const { environmentIds } = useEnvironmentYunooIssues();
  return useProjects().filter(
    (project) =>
      environmentIds.includes(project.environmentId) &&
      project.isScratch !== true &&
      (project.archivedAt ?? null) === null,
  );
}

type YunooProject = ReturnType<typeof useYunooProjects>[number];

const projectKey = (project: YunooProject) => `yunoo|${project.environmentId}|${project.id}`;

/**
 * The tracker scopes a new issue can be filed in: the ones the list reads, asked for one issue
 * each, so the answer names them with what each tracker can do.
 */
function useTrackerDestinations() {
  const { environments } = useWorkspaceState();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const projects = useProjects();
  const targets = environments
    .filter(
      (environment) =>
        environment.connectionState === "connected" &&
        configs.get(environment.environmentId)?.environment.capabilities.issues === true,
    )
    .map(({ environmentId }) => ({
      environmentId,
      input: { state: "open" as const, involvement: "all" as const, limit: 1 },
    }))
    .sort((left, right) => left.environmentId.localeCompare(right.environmentId));
  const { answers, isPending } = useIssueList(targets);
  return {
    trackers: creatableTrackerScopes(
      issueFilterScopes(holdIssuePages(answers, new Map()), projects),
      answers,
    ),
    isPending,
  };
}

/** A new issue, in Yunoo or in a tracker: a title is enough. */
export function NewIssueScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const projects = useYunooProjects();
  const { trackers, isPending } = useTrackerDestinations();
  const [draft, setDraft] = useAtom(draftAtom);
  const titleRef = useRef<TextInputInstance>(null);
  const [another, setAnother] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  const chosenProject = projects.find((project) => projectKey(project) === draft.destination);
  const chosenTracker = trackers.find(
    (tracker) => trackerDestinationKey(tracker) === draft.destination,
  );
  // A place that was chosen and is not there is said, never replaced: the issue would be filed
  // somewhere else.
  const missing = draft.destination !== "" && !chosenProject && !chosenTracker;
  const project = missing || chosenTracker ? undefined : (chosenProject ?? projects[0]);
  const tracker = missing || project ? undefined : (chosenTracker ?? trackers[0]);

  /** Files the issue once, whatever is touched meanwhile. Returns what to call it, or null. */
  const submit = async (file: () => Promise<{ name: string } | { error: string }>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setCreated(null);
    const result = await file();
    inFlight.current = false;
    setBusy(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setDraft((current) => ({ ...current, title: "", description: "" }));
    if (!another) {
      navigation.goBack();
      return;
    }
    setCreated(result.name);
    titleRef.current?.focus();
  };

  const severalEnvironments = projects.some(
    (entry) => entry.environmentId !== projects[0]?.environmentId,
  );
  const { environments } = useWorkspaceState();
  const projectLabel = (entry: YunooProject) =>
    severalEnvironments
      ? `${entry.title} · ${environments.find((candidate) => candidate.environmentId === entry.environmentId)?.environmentLabel ?? ""}`
      : entry.title;
  const trackerLabel = (entry: TrackerDestination) =>
    `${issueTrackerName(entry.input.tracker)} · ${entry.input.scope}`;
  const goTo = (destination: string) => () => setDraft((current) => ({ ...current, destination }));
  const places: ReadonlyArray<ChoiceGroup> = [
    {
      title: gt`In Yunoo`,
      choices: projects.map((entry) => ({
        key: projectKey(entry),
        label: projectLabel(entry),
        icon: "folder" as const,
        selected: entry === project,
        onPick: goTo(projectKey(entry)),
      })),
    },
    {
      title: gt`In a tracker`,
      choices: trackers.map((entry) => ({
        key: trackerDestinationKey(entry),
        label: trackerLabel(entry),
        icon: "folder" as const,
        selected: entry === tracker,
        onPick: goTo(trackerDestinationKey(entry)),
      })),
    },
  ];
  const form: IssueFormProps = {
    draft,
    canSubmit: draft.title.trim() !== "" && !busy,
    busy,
    submit,
    another: (
      <NdRow
        icon="doc.on.doc"
        title={gt`Create another one after`}
        trailing={
          <ThemedSwitch
            value={another}
            onValueChange={setAnother}
            accessibilityLabel={gt`Create another one after`}
          />
        }
      />
    ),
    head: (
      <>
        <IssueTextFields
          titleRef={titleRef}
          title={draft.title}
          onTitleChange={(title) => {
            setCreated(null);
            setDraft((current) => ({ ...current, title }));
          }}
          titleMaxLength={tracker ? 1024 : 300}
          description={draft.description}
          onDescriptionChange={(description) =>
            setDraft((current) => ({ ...current, description }))
          }
          disabled={busy}
          autoFocus
        />
        {error === null && created === null ? null : (
          <NdText
            selectable
            size="secondary"
            accessibilityLiveRegion="polite"
            className={error === null ? "text-nd-muted" : "text-nd-negative"}
            style={{ paddingHorizontal: ND.gutter, paddingBottom: 8 }}
          >
            {error ?? gt`${{ name: created ?? "" }} is created`}
          </NdText>
        )}
        <ChoiceRow
          title={gt`Project`}
          icon="folder"
          value={
            project
              ? projectLabel(project)
              : tracker
                ? trackerLabel(tracker)
                : isPending
                  ? gt`Loading…`
                  : gt({ context: "the project chosen before cannot be reached" })`Unavailable`
          }
          groups={places}
          disabled={busy}
        />
      </>
    ),
  };
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar title={gt`New issue`} onBack={() => navigation.goBack()} />
      {project ? (
        <YunooIssueForm key={project.environmentId} {...form} project={project} />
      ) : tracker ? (
        <TrackerIssueForm key={trackerDestinationKey(tracker)} {...form} tracker={tracker} />
      ) : missing ? (
        <FormPage {...form} fields={null} onSubmit={null} />
      ) : isPending ? (
        <View className="flex-1 items-center justify-center">
          <AppActivityIndicator colorClassName="accent-nd-muted" />
        </View>
      ) : (
        <NdEmptyState>{gt`No connected environment has a project to create an issue in.`}</NdEmptyState>
      )}
    </View>
  );
}

interface IssueFormProps {
  readonly draft: { readonly title: string; readonly description: string };
  readonly canSubmit: boolean;
  readonly busy: boolean;
  readonly submit: (file: () => Promise<{ name: string } | { error: string }>) => Promise<void>;
  /** The texts and the project, above what depends on where the issue goes. */
  readonly head: React.ReactNode;
  readonly another: React.ReactNode;
}

function FormPage(
  props: IssueFormProps & {
    readonly fields: React.ReactNode;
    readonly onSubmit: (() => void) | null;
    /** Why this device may not create one here. */
    readonly refused?: string | null;
  },
) {
  const gt = useGT();
  return (
    <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
      <ScreenScrollView
        className="flex-1 bg-nd-canvas"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        contentContainerStyle={{ paddingBottom: 16 }}
      >
        {props.head}
        {props.fields}
        {props.another}
        {props.refused ? (
          <NdText
            size="secondary"
            className="text-nd-muted"
            style={{ paddingHorizontal: ND.gutter, paddingTop: 8 }}
          >
            {props.refused}
          </NdText>
        ) : null}
      </ScreenScrollView>
      <NdPageActions>
        <NdPill
          strong
          className="flex-1"
          label={gt`Create the issue`}
          busy={props.busy}
          disabled={!props.canSubmit || props.onSubmit === null || !!props.refused}
          onPress={() => props.onSubmit?.()}
        />
      </NdPageActions>
    </KeyboardAvoidingView>
  );
}

function YunooIssueForm(props: IssueFormProps & { readonly project: YunooProject }) {
  const gt = useGT();
  const { project, busy } = props;
  const statuses = useIssueStatusLabels();
  const create = useAtomCommand(yunooIssueEnvironment.create, { reportFailure: false });
  const allowed = useAtomValue(yunooIssueEnvironment.create.permissionAtom(project.environmentId));
  const [status, setStatus] = useState<YunooIssueStatus>("todo");
  const [priority, setPriority] = useState<IssuePriority>("none");
  const [assignee, setAssignee] = useState<YunooIssueActor | null>(null);
  const [labels, setLabels] = useState<ReadonlyArray<string>>([]);
  return (
    <FormPage
      {...props}
      refused={allowed ? null : gt`This device isn't allowed to create issues on this environment.`}
      fields={
        <>
          <ActorRow
            environmentId={project.environmentId}
            projectId={project.id}
            assignee={assignee}
            onPick={setAssignee}
            disabled={busy}
          />
          <ChoiceRow
            title={gt({ context: "issue state" })`State`}
            value={statuses[status]}
            leading={<IssueStatusIcon status={status} />}
            disabled={busy}
            groups={[
              {
                choices: YUNOO_ISSUE_STATUSES.map((entry) => ({
                  key: entry,
                  label: statuses[entry],
                  leading: <IssueStatusIcon status={entry} />,
                  selected: entry === status,
                  onPick: () => setStatus(entry),
                })),
              },
            ]}
          />
          <PriorityRow priority={priority} onPick={setPriority} disabled={busy} />
          <TypedLabelsRow labels={labels} onChange={setLabels} disabled={busy} />
        </>
      }
      onSubmit={() =>
        void props.submit(async () => {
          const result = await create({
            environmentId: project.environmentId,
            input: {
              projectId: project.id,
              title: props.draft.title.trim(),
              description: props.draft.description,
              status,
              priority,
              assignee,
              labels,
            },
          });
          return AsyncResult.isSuccess(result)
            ? { name: result.value.identifier }
            : { error: issueCommandError(result) ?? "" };
        })
      }
    />
  );
}

function TrackerIssueForm(props: IssueFormProps & { readonly tracker: TrackerDestination }) {
  const gt = useGT();
  const { tracker, busy } = props;
  const { environmentId, input, capabilities } = tracker;
  const create = useAtomCommand(issueEnvironment.create, { reportFailure: false });
  const allowed = useAtomValue(issueEnvironment.create.permissionAtom(environmentId));
  const candidates = useEnvironmentQuery(issueEnvironment.candidates({ environmentId, input }));
  const [state, setState] = useState<string | null>(null);
  const [priority, setPriority] = useState<IssuePriority>("none");
  const [assignee, setAssignee] = useState<string | null>(null);
  const [labels, setLabels] = useState<ReadonlyArray<string>>([]);
  const states = capabilities.createState === true ? (candidates.data?.states ?? []) : [];
  const chosenState = states.find((entry) => entry.name === state);
  const nobody = gt({ context: "no assignees" })`Nobody`;
  const person = candidates.data?.assignees.find((entry) => entry.login === assignee);
  const none = gt({ context: "no labels" })`None`;
  const byDefault = gt({ context: "the state a tracker gives a new issue" })`Default`;
  const partial =
    candidates.data?.truncated === true ? gt`Only the first ones are listed.` : undefined;
  return (
    <FormPage
      {...props}
      refused={allowed ? null : gt`This device isn't allowed to create issues on this environment.`}
      fields={
        <>
          {capabilities.assignees ? (
            <ChoiceRow
              title={gt({ context: "who works on an issue" })`Assigned to`}
              value={person ? (person.name ?? person.login) : nobody}
              icon="person.crop.circle"
              disabled={busy}
              note={partial}
              groups={[
                {
                  choices: [
                    {
                      key: "@@nobody",
                      label: nobody,
                      icon: "xmark",
                      selected: assignee === null,
                      onPick: () => setAssignee(null),
                    },
                    ...(candidates.data?.assignees ?? []).map((entry) => ({
                      key: entry.login,
                      label: entry.name ?? entry.login,
                      icon: "person.crop.circle" as const,
                      selected: entry.login === assignee,
                      onPick: () => setAssignee(entry.login),
                    })),
                  ],
                },
              ]}
            />
          ) : null}
          {states.length > 0 ? (
            <ChoiceRow
              title={gt({ context: "issue state" })`State`}
              value={chosenState?.name ?? byDefault}
              leading={
                <IssueStatusIcon status={chosenState ? trackerIssueStatus(chosenState) : "todo"} />
              }
              disabled={busy}
              groups={[
                {
                  choices: [
                    {
                      key: "@@default",
                      label: byDefault,
                      leading: <IssueStatusIcon status="todo" />,
                      selected: chosenState === undefined,
                      onPick: () => setState(null),
                    },
                    ...states.map((entry) => ({
                      key: entry.name,
                      label: entry.name,
                      leading: <IssueStatusIcon status={trackerIssueStatus(entry)} />,
                      selected: entry === chosenState,
                      onPick: () => setState(entry.name),
                    })),
                  ],
                },
              ]}
            />
          ) : null}
          {capabilities.createPriority === true ? (
            <PriorityRow priority={priority} onPick={setPriority} disabled={busy} />
          ) : null}
          {capabilities.labels ? (
            <ChoiceRow
              several
              title={gt`Labels`}
              value={labels.join(", ") || none}
              icon="tag"
              disabled={busy}
              note={partial}
              groups={[
                {
                  choices: (candidates.data?.labels ?? []).map(({ name }) => ({
                    key: name,
                    label: name,
                    icon: "tag" as const,
                    selected: labels.includes(name),
                    onPick: () =>
                      setLabels((current) =>
                        current.includes(name)
                          ? current.filter((entry) => entry !== name)
                          : [...current, name],
                      ),
                  })),
                },
              ]}
            />
          ) : null}
          {candidates.error === null ? null : (
            <NdText
              size="secondary"
              className="text-nd-muted"
              style={{ paddingHorizontal: ND.gutter, paddingVertical: 8 }}
            >
              {candidates.error}
            </NdText>
          )}
        </>
      }
      onSubmit={() =>
        void props.submit(async () => {
          const result = await create({
            environmentId,
            input: {
              ...input,
              title: props.draft.title.trim(),
              body: props.draft.description,
              labels,
              assignees: assignee === null ? [] : [assignee],
              ...(chosenState ? { state: chosenState.name } : {}),
              ...(priority === "none" ? {} : { priority }),
            },
          });
          if (!AsyncResult.isSuccess(result)) return { error: issueCommandError(result) ?? "" };
          refreshIssueLists(environmentId);
          return { name: result.value.displayKey };
        })
      }
    />
  );
}
