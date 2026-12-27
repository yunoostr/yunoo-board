import { useAtomValue } from "@effect/atom-react";
import {
  type AutomationFixItem,
  type AutomationId,
  type AutomationStep,
  type AutomationStepField,
  type AutomationStepToFix,
  type AutomationStepValues,
  type EnvironmentId,
  ProjectId,
  type WorkflowRunDetail,
} from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { automationEnvironment } from "../../state/automations";
import { issueEnvironment } from "../../state/issues";
import { pullRequestEnvironment } from "../../state/pull-requests";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useProjectAt } from "./automationStepText";
import { useWithheldField, useWithheldText } from "./automationText";

/** What a person changed of a failed step and has not sent yet. */
export interface StepDraft {
  readonly values: AutomationStepValues;
  /** The issue or the pull request chosen, as its service names it. */
  readonly item?: AutomationFixItem;
  /** Another is being looked up: until it is known, the step would go to the one before. */
  readonly isChoosing?: boolean;
}

/** Changes a draft from what it is by then: more may be typed while an address is looked up. */
export type ChangeDraft = (change: (before: StepDraft | undefined) => StepDraft) => void;

const without = (
  values: AutomationStepValues,
  field: AutomationStepField,
): AutomationStepValues => {
  const { [field]: _left, ...others } = values;
  return others;
};

const isAddress = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());
const LISTED = 20;
const TYPING_MS = 250;

function Problem(props: { readonly text: string | undefined }) {
  return props.text === undefined ? null : (
    <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
      {props.text}
    </Text>
  );
}

function Label(props: { readonly text: string }) {
  return (
    <Text textRole="footnote" className="font-yunoo-medium text-foreground-secondary">
      {props.text}
    </Text>
  );
}

function TextField(props: {
  readonly label: string;
  readonly value: string;
  readonly problem: string | undefined;
  readonly multiline?: boolean;
  readonly onChange: (text: string) => void;
}) {
  return (
    <View className="gap-1.5">
      <Label text={props.label} />
      <TextInput
        accessibilityLabel={props.label}
        value={props.value}
        multiline={props.multiline === true}
        // Its own scroll takes over past a screenful, so the buttons under it stay in reach.
        className={props.multiline === true ? "max-h-64 min-h-24" : undefined}
        textAlignVertical={props.multiline === true ? "top" : undefined}
        onChangeText={props.onChange}
      />
      <Problem text={props.problem} />
    </View>
  );
}

/** A setting chosen in a list, which unfolds under it. */
function Unfolding(props: {
  readonly label: string;
  /** What is chosen; null for nothing yet. */
  readonly value: string | null;
  readonly placeholder: string;
  readonly problem: string | undefined;
  /** What to know of the choice, when nothing is wrong with it. */
  readonly note?: string | undefined;
  readonly busy?: boolean;
  readonly children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View className="gap-1.5">
      <Label text={props.label} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${props.label}, ${props.value ?? props.placeholder}`}
        accessibilityState={{ expanded: open, busy: props.busy === true }}
        disabled={props.busy === true}
        onPress={() => setOpen(!open)}
        className="min-h-13.5 flex-row items-center gap-3 rounded-2xl border border-input-border bg-input px-3.5 py-3 active:opacity-70"
      >
        <Text
          className={cn(
            "min-w-0 flex-1 text-base",
            props.value === null ? "text-foreground-muted" : "text-foreground",
          )}
        >
          {props.value ?? props.placeholder}
        </Text>
        {props.busy === true ? (
          <AppActivityIndicator />
        ) : (
          <SymbolView
            name={open ? "chevron.up" : "chevron.down"}
            size={14}
            tintColorClassName="accent-chevron"
          />
        )}
      </Pressable>
      {open ? (
        <View className="overflow-hidden rounded-2xl border border-input-border bg-input">
          {props.children(() => setOpen(false))}
        </View>
      ) : null}
      <Problem text={props.problem} />
      {props.problem !== undefined || props.note === undefined ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.note}
        </Text>
      )}
    </View>
  );
}

function Option(props: {
  readonly label: string;
  readonly detail?: string;
  readonly role: "radio" | "checkbox" | "button";
  readonly chosen: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={props.role}
      accessibilityLabel={[props.label, props.detail ?? ""]
        .filter((part) => part !== "")
        .join(", ")}
      accessibilityState={props.role === "button" ? {} : { checked: props.chosen }}
      onPress={props.onPress}
      className="min-h-11 flex-row items-center gap-3 border-b border-border-subtle px-3.5 py-2.5 active:bg-subtle"
    >
      <View className="min-w-0 flex-1">
        <Text className="text-base text-foreground">{props.label}</Text>
        {props.detail === undefined ? null : (
          <Text textRole="footnote" className="text-foreground-muted" numberOfLines={2}>
            {props.detail}
          </Text>
        )}
      </View>
      {props.chosen ? (
        <SymbolView name="checkmark" size={16} tintColorClassName="accent-primary-text" />
      ) : null}
    </Pressable>
  );
}

function Said(props: { readonly text: string }) {
  return (
    <Text textRole="footnote" className="px-3.5 py-3 text-foreground-muted">
      {props.text}
    </Text>
  );
}

function Search(props: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly onSubmit?: () => void;
}) {
  return (
    <TextInput
      accessibilityLabel={props.label}
      placeholder={props.label}
      value={props.value}
      autoCapitalize="none"
      autoCorrect={false}
      onChangeText={props.onChange}
      onSubmitEditing={props.onSubmit}
      className="rounded-none border-0 border-b border-border-subtle"
    />
  );
}

/** Labels the tracker has, chosen in its list with a search; typed when the list did not come. */
function LabelsField(props: {
  readonly label: string;
  readonly value: ReadonlyArray<string>;
  readonly options: ReadonlyArray<string>;
  readonly problem: string | undefined;
  readonly onChange: (value: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  /** What is typed by hand, commas and all: the labels are read from it as it is. */
  const [typed, setTyped] = useState<string | null>(null);
  if (props.options.length === 0) {
    return (
      <TextField
        label={props.label}
        value={typed ?? props.value.join(", ")}
        problem={props.problem}
        onChange={(text) => {
          setTyped(text);
          props.onChange(
            text
              .split(",")
              .map((name) => name.trim())
              .filter((name) => name !== ""),
          );
        }}
      />
    );
  }
  const found = [...new Set([...props.value, ...props.options])].filter((name) =>
    name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Unfolding
      label={props.label}
      value={props.value.length === 0 ? null : props.value.join(", ")}
      placeholder={gt`Choose…`}
      problem={props.problem}
    >
      {() => (
        <>
          <Search label={gt`Search a label`} value={query} onChange={setQuery} />
          {found.length === 0 ? <Said text={gt`No label matches.`} /> : null}
          {found.slice(0, LISTED).map((name) => {
            const chosen = props.value.includes(name);
            return (
              <Option
                key={name}
                role="checkbox"
                label={name}
                chosen={chosen}
                onPress={() =>
                  props.onChange(
                    chosen ? props.value.filter((each) => each !== name) : [...props.value, name],
                  )
                }
              />
            );
          })}
        </>
      )}
    </Unfolding>
  );
}

/** The project's open issues or pull requests that match, newest change first; null while read. */
function useItems(
  environmentId: EnvironmentId,
  kind: "issue" | "pullRequest",
  project: string,
  query: string,
) {
  const input = {
    state: "open" as const,
    projectId: ProjectId.make(project),
    limit: LISTED,
    ...(query === "" ? {} : { query: query.slice(0, 200) }),
  };
  const issues = useEnvironmentQuery(
    kind === "issue" ? issueEnvironment.list({ environmentId, input }) : null,
  );
  const pullRequests = useEnvironmentQuery(
    kind === "pullRequest" ? pullRequestEnvironment.list({ environmentId, input }) : null,
  );
  const items =
    kind === "issue"
      ? issues.data?.entries.map((each) => ({
          name: each.displayKey,
          title: each.title,
          url: each.url,
        }))
      : pullRequests.data?.entries.map((each) => ({
          name: `#${each.number}`,
          title: each.title,
          url: each.url,
        }));
  const read = kind === "issue" ? issues : pullRequests;
  return { items: items ?? null, failed: read.error !== null };
}

/** Another issue or pull request of the step's project, searched for or by its address. */
function Items(props: {
  readonly environmentId: EnvironmentId;
  readonly kind: "issue" | "pullRequest";
  readonly project: string;
  readonly current: string | undefined;
  readonly onPick: (url: string) => void;
}) {
  const gt = useGT();
  const withheld = useWithheldText();
  const [typed, setTyped] = useState("");
  const query = useDebouncedValue(typed.trim(), TYPING_MS);
  const { items, failed } = useItems(
    props.environmentId,
    props.kind,
    props.project,
    isAddress(query) ? "" : query,
  );
  const use = () => props.onPick(typed.trim());
  return (
    <>
      <Search
        label={gt`Search, or paste an address`}
        value={typed}
        onChange={setTyped}
        onSubmit={() => {
          if (isAddress(typed)) use();
        }}
      />
      {isAddress(typed) ? (
        <Option role="button" label={gt`Use this address`} chosen={false} onPress={use} />
      ) : failed ? (
        <Said text={gt`The list could not be read. You can paste an address.`} />
      ) : items === null ? (
        <View className="items-center py-3">
          <AppActivityIndicator />
        </View>
      ) : items.length === 0 ? (
        <Said text={gt`None matches.`} />
      ) : (
        items.map((each) => (
          <Option
            key={each.url}
            role="radio"
            label={each.name}
            detail={withheld(each.title)}
            chosen={each.url === props.current}
            onPress={() => props.onPick(each.url)}
          />
        ))
      )}
    </>
  );
}

/** Why the server did not take a value, in a sentence. */
function useProblemText(kind: "issue" | "pullRequest") {
  const gt = useGT();
  return (code: string): string => {
    switch (code) {
      case "empty":
        return gt`It cannot be empty.`;
      case "tooLong":
        return gt`It is too long.`;
      case "tooMany":
        return gt`There are too many.`;
      case "hidden":
        return gt`Part of this text is hidden here because it is a secret. Write the text without it, or put it back as it was.`;
      case "notFound":
        return kind === "issue"
          ? gt`This issue was not found in the step's project.`
          : gt`This pull request was not found in the step's project.`;
      case "otherProject":
        return kind === "issue"
          ? gt`This issue is in another project. Choose one of the step's project.`
          : gt`This pull request is in another project. Choose one of the step's project.`;
      case "gone":
        return gt`It no longer exists. Choose another one.`;
      case "unread":
        return gt`It could not be checked: the service did not answer. Try again.`;
      default:
        return gt`It cannot be used here.`;
    }
  };
}

export interface StepFix {
  /** The fields, or what is said while there are none. */
  readonly fields: ReactNode;
  /** What the person changed, to send with the resume; null when nothing was, for a plain one. */
  readonly changed: AutomationStepValues | null;
  /** Says beside its field why the server did not take a value. */
  readonly refused: (problems: ReadonlyArray<{ field: string; code: string }>) => void;
  /** Resuming as it stands would fail again, or go to the item before. */
  readonly mustWait: boolean;
}

/** What a person may correct of the step the run stopped on; null when they may correct nothing. */
export function useStepFix(props: {
  readonly environmentId: EnvironmentId;
  readonly automationId: AutomationId;
  readonly run: WorkflowRunDetail["run"];
  /** The failed step, or null when it cannot be corrected. */
  readonly step: AutomationStep | null;
  /** The state the step moves to is gone: resuming with it only fails again. */
  readonly isStateGone: boolean;
  readonly draft: StepDraft | undefined;
  readonly onDraft: ChangeDraft;
}): StepFix | null {
  const { automationId: id, draft, environmentId, run, step } = props;
  const mayFix = useAtomValue(automationEnvironment.fixStep.permissionAtom(environmentId));
  const pause = { id, runId: run.runId, pausedAt: run.updatedAt };
  const isOpen = step !== null && mayFix && run.status === "paused" && !run.retired;
  const known = useEnvironmentQuery(
    isOpen ? automationEnvironment.stepToFix({ environmentId, input: pause }) : null,
  );
  const names = useEnvironmentQuery(
    isOpen && known.data !== null && known.data.project !== ""
      ? automationEnvironment.names({ environmentId, input: { project: known.data.project } })
      : null,
  ).data;
  const [problems, setProblems] = useState<ReadonlyMap<string, string>>(new Map());
  const gt = useGT();
  if (!isOpen) return null;

  const states = names?.states ?? [];
  const asked = known.data?.values.state;
  // With no list to choose from, the state is typed over the one that is gone.
  const lacksState =
    props.isStateGone &&
    draft?.values.state === undefined &&
    asked !== undefined &&
    states.length > 0 &&
    !states.includes(asked);
  const changed = draft?.values ?? {};
  return {
    fields:
      known.data !== null ? (
        <Fields
          environmentId={environmentId}
          pause={pause}
          kind={step.type === "pullRequest" ? "pullRequest" : "issue"}
          known={known.data}
          states={states}
          labels={names?.labels ?? []}
          lacksState={lacksState}
          draft={draft}
          problems={problems}
          onProblem={(field, code) =>
            setProblems((before) => {
              const next = new Map(before);
              if (code === null) next.delete(field);
              else next.set(field, code);
              return next;
            })
          }
          onDraft={props.onDraft}
        />
      ) : known.error === null || known.isPending ? (
        <View className="items-start py-1">
          <AppActivityIndicator />
        </View>
      ) : (
        <View className="gap-2">
          <Text textRole="footnote" className="text-foreground">
            {gt`What the step was going to write could not be read.`}
          </Text>
          <Button size="compact" label={gt`Try again`} onPress={known.refresh} />
        </View>
      ),
    changed: Object.keys(changed).length > 0 ? changed : null,
    refused: (refused) => setProblems(new Map(refused.map(({ field, code }) => [field, code]))),
    mustWait: lacksState || draft?.isChoosing === true,
  };
}

function Fields(props: {
  readonly environmentId: EnvironmentId;
  readonly pause: { readonly id: AutomationId; readonly runId: string; readonly pausedAt: string };
  readonly kind: "issue" | "pullRequest";
  readonly known: AutomationStepToFix;
  readonly states: ReadonlyArray<string>;
  readonly labels: ReadonlyArray<string>;
  readonly lacksState: boolean;
  readonly draft: StepDraft | undefined;
  readonly problems: ReadonlyMap<string, string>;
  readonly onProblem: (field: AutomationStepField, code: string | null) => void;
  readonly onDraft: ChangeDraft;
}) {
  const gt = useGT();
  const { draft, environmentId, kind, known } = props;
  const hidden = useWithheldField();
  const problemText = useProblemText(kind);
  const project = useProjectAt(environmentId)(known.project);
  const lookUp = useAtomCommand(automationEnvironment.fixItem, { reportFailure: false });
  const values = { ...known.values, ...draft?.values };
  const item = draft?.item ?? known.item;
  const change = (field: AutomationStepField, value: AutomationStepValues) => {
    props.onProblem(field, null);
    props.onDraft((before) => {
      const others = without(before?.values ?? {}, field);
      const isBack = JSON.stringify(value[field]) === JSON.stringify(known.values[field]);
      return { ...before, values: isBack ? others : { ...others, ...value } };
    });
  };
  const pick = async (url: string) => {
    props.onDraft((before) => ({ values: {}, ...before, isChoosing: true }));
    const result = await lookUp({ environmentId, input: { ...props.pause, url } });
    props.onDraft((before) => ({ values: {}, ...before, isChoosing: false }));
    const found = result._tag === "Success" ? result.value : null;
    const chosen = found?.item ?? null;
    if (chosen === null) return props.onProblem("item", found?.problem ?? "unread");
    change("item", { item: chosen.url });
    props.onDraft((before) => ({ values: {}, ...before, item: chosen }));
  };
  const said = (field: AutomationStepField) => {
    const code = props.problems.get(field);
    return code === undefined ? undefined : problemText(code);
  };
  const priorities: ReadonlyArray<readonly [string, string]> = [
    ["urgent", gt({ context: "priority of an issue" })`Urgent`],
    ["high", gt({ context: "priority of an issue" })`High`],
    ["medium", gt({ context: "priority of an issue" })`Medium`],
    ["low", gt({ context: "priority of an issue" })`Low`],
    ["none", gt({ context: "priority of an issue" })`None`],
  ];
  const { body, issueTitle, state, priority, labels, assignee } = values;
  const isChanged = Object.keys(draft?.values ?? {}).length > 0;
  // One no longer in the list stays shown, so the step does not change by itself.
  const states =
    state === undefined || props.lacksState || props.states.includes(state)
      ? props.states
      : [state, ...props.states];
  return (
    <View className="gap-4">
      {values.item === undefined ? null : (
        <Unfolding
          label={kind === "issue" ? gt`Issue` : gt`Pull request`}
          value={
            item === undefined
              ? hidden.shown(values.item) || null
              : hidden.shown(gt`${{ item: item.name }}: ${{ title: item.title }}`)
          }
          placeholder={gt`Choose…`}
          busy={draft?.isChoosing === true}
          problem={said("item")}
          note={
            item?.isClosed !== true
              ? undefined
              : kind === "issue"
                ? gt`This issue is closed. The step is done on it all the same.`
                : gt`This pull request is closed. The step is done on it all the same.`
          }
        >
          {(close) => (
            <Items
              environmentId={environmentId}
              kind={kind}
              project={project?.id ?? known.project}
              current={item?.url}
              onPick={(url) => {
                close();
                void pick(url);
              }}
            />
          )}
        </Unfolding>
      )}
      {issueTitle === undefined ? null : (
        <TextField
          label={gt`Title`}
          value={hidden.shown(issueTitle)}
          problem={said("issueTitle")}
          onChange={(text) =>
            change("issueTitle", { issueTitle: hidden.typed(text, known.values.issueTitle) })
          }
        />
      )}
      {body === undefined ? null : (
        <TextField
          multiline
          label={
            issueTitle === undefined
              ? gt({ context: "what is written on an issue" })`Comment`
              : gt`Description`
          }
          value={hidden.shown(body)}
          problem={said("body")}
          onChange={(text) => change("body", { body: hidden.typed(text, known.values.body) })}
        />
      )}
      {state === undefined ? null : props.states.length === 0 ? (
        <TextField
          label={gt`State`}
          value={state}
          problem={said("state")}
          onChange={(next) => change("state", { state: next })}
        />
      ) : (
        <Unfolding
          label={gt`State`}
          value={props.lacksState ? null : state}
          placeholder={gt`Choose another state`}
          problem={said("state")}
        >
          {(close) =>
            states.map((name) => (
              <Option
                key={name}
                role="radio"
                label={name}
                chosen={!props.lacksState && name === state}
                onPress={() => {
                  close();
                  change("state", { state: name });
                }}
              />
            ))
          }
        </Unfolding>
      )}
      {priority === undefined ? null : (
        <Unfolding
          label={gt`Priority`}
          value={priorities.find(([key]) => key === priority)?.[1] ?? priority}
          placeholder={gt`Choose…`}
          problem={said("priority")}
        >
          {(close) =>
            priorities.map(([key, name]) => (
              <Option
                key={key}
                role="radio"
                label={name}
                chosen={key === priority}
                onPress={() => {
                  close();
                  change("priority", { priority: key });
                }}
              />
            ))
          }
        </Unfolding>
      )}
      {labels === undefined ? null : (
        <LabelsField
          label={gt`Labels`}
          value={labels}
          options={props.labels}
          problem={said("labels")}
          onChange={(next) => change("labels", { labels: next })}
        />
      )}
      {assignee === undefined ? null : (
        <TextField
          label={gt`Assignee`}
          value={hidden.shown(assignee)}
          problem={said("assignee")}
          onChange={(text) =>
            change("assignee", { assignee: hidden.typed(text, known.values.assignee) })
          }
        />
      )}
      <Text textRole="footnote" className="text-foreground-muted">
        {gt`For this time only. For the next ones, change the automation on a computer.`}
      </Text>
      {isChanged && known.isApproved === true ? (
        <Text textRole="footnote" className="text-foreground">
          {gt`This is not what was approved earlier in this run. If you resume, the corrected step is done without asking for approval again.`}
        </Text>
      ) : null}
    </View>
  );
}
