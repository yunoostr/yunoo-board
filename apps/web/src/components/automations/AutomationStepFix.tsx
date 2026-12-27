import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { isWorkflowMovedOn } from "@yunoo/client-runtime/workflows";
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
import { T, useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import { automationEnvironment } from "~/state/automations";
import { issueEnvironment } from "~/state/issues";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SelectButton } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { Choice, Field, Missing, StillToFill } from "./automationFields";
import type { Outcome } from "./AutomationRunActions";
import { LabelsField, StateField, useNames } from "./AutomationStepPanel";
import { servicePresentation, useProjectAt } from "./automationStepText";
import { useWithheldField, useWithheldText } from "./withheldText";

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

/** The project's open issues or pull requests that match, newest change first; null while read. */
function useItems(
  environmentId: EnvironmentId,
  kind: "issue" | "pullRequest",
  project: string,
  query: string | null,
) {
  const search = query === null || query === "" ? {} : { query: query.slice(0, 200) };
  const input = {
    state: "open" as const,
    projectId: ProjectId.make(project),
    limit: LISTED,
    ...search,
  };
  const issues = useEnvironmentQuery(
    kind === "issue" && query !== null ? issueEnvironment.list({ environmentId, input }) : null,
  );
  const pullRequests = useEnvironmentQuery(
    kind === "pullRequest" && query !== null
      ? pullRequestEnvironment.list({ environmentId, input })
      : null,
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

/** The issue or the pull request the step is about, changed for another of the same project. */
function ItemField(props: {
  readonly environmentId: EnvironmentId;
  readonly kind: "issue" | "pullRequest";
  readonly project: string;
  /** Its address as the step wrote it, for when the item itself could not be read. */
  readonly address: string;
  readonly item: AutomationFixItem | undefined;
  readonly busy: boolean;
  readonly onPick: (url: string) => void;
}) {
  const gt = useGT();
  const withheld = useWithheldText();
  const { item, kind } = props;
  const title = withheld(item?.title ?? "");
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const query = useDebouncedValue(typed.trim(), TYPING_MS);
  const address = isAddress(typed);
  const { items, failed } = useItems(
    props.environmentId,
    kind,
    props.project,
    open && !address ? (isAddress(query) ? "" : query) : null,
  );
  const label = kind === "issue" ? gt`Issue` : gt`Pull request`;
  const Logo = item === undefined ? null : servicePresentation(item.service).Icon;
  const pick = (url: string) => {
    setOpen(false);
    setTyped("");
    props.onPick(url);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">{label}</span>
      <Popover open={open} onOpenChange={(next) => setOpen(next && !props.busy)}>
        <PopoverTrigger
          render={
            <SelectButton
              className="w-full"
              aria-busy={props.busy}
              aria-label={
                item === undefined
                  ? label
                  : gt`${{ item: item.name }}: ${{ title }}. Choose another one`
              }
            />
          }
        >
          {item === undefined ? (
            withheld(props.address) || <span className="text-muted-foreground">{gt`Choose…`}</span>
          ) : (
            <span className="flex items-center gap-2">
              {props.busy ? (
                <Spinner size="sm" />
              ) : Logo === null ? null : (
                <Logo aria-hidden className="size-4 shrink-0" />
              )}
              <span className="shrink-0 text-muted-foreground">{item.name}</span>
              <span className="min-w-0 truncate">{title}</span>
            </span>
          )}
        </PopoverTrigger>
        <PopoverPopup align="end" width="md">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (address) pick(typed.trim());
            }}
          >
            <Input
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              aria-label={gt`Search, or paste an address`}
              placeholder={gt`Search, or paste an address`}
            />
          </form>
          <div className="mt-2 flex max-h-72 flex-col overflow-y-auto">
            {address ? (
              <button type="button" className={ROW} onClick={() => pick(typed.trim())}>
                <span className="truncate">{gt`Use this address`}</span>
              </button>
            ) : failed ? (
              <p className="px-2 py-1.5 text-sm text-muted-foreground">
                {gt`The list could not be read. You can paste an address.`}
              </p>
            ) : items === null ? (
              <Spinner size="sm" tone="muted" className="m-2" />
            ) : items.length === 0 ? (
              <p className="px-2 py-1.5 text-sm text-muted-foreground">{gt`None matches.`}</p>
            ) : (
              items.map((each) => (
                <button
                  key={each.url}
                  type="button"
                  aria-current={each.url === item?.url}
                  className={ROW}
                  onClick={() => pick(each.url)}
                >
                  <span className="shrink-0 tabular-nums">{each.name}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {each.title}
                  </span>
                </button>
              ))
            )}
          </div>
        </PopoverPopup>
      </Popover>
      <StillToFill name="item" />
    </div>
  );
}

const ROW =
  "flex items-baseline gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none aria-[current=true]:font-medium";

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
  /** Sends what was changed and resumes the run; null when nothing was, for a plain resume. */
  readonly send: (() => Promise<Outcome | "kept">) | null;
  readonly isChoosing: boolean;
}

/** What a person may correct of the step the run stopped on; null when they may correct nothing. */
export function useStepFix(props: {
  readonly environmentId: EnvironmentId;
  readonly automationId: AutomationId;
  readonly run: WorkflowRunDetail["run"];
  /** The failed step, or null when it cannot be corrected. */
  readonly step: AutomationStep | null;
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
  const fixStep = useAtomCommand(automationEnvironment.fixStep, { reportFailure: false });
  const [problems, setProblems] = useState<ReadonlyMap<string, string>>(new Map());
  if (!isOpen) return null;

  const changed = draft?.values ?? {};
  const isChanged = Object.keys(changed).length > 0;
  const send = async (): Promise<Outcome | "kept"> => {
    const result = await fixStep({
      environmentId,
      input: { ...pause, step: step.id, values: changed },
    });
    if (result._tag !== "Success") {
      return isWorkflowMovedOn(squashAtomCommandFailure(result)) ? "movedOn" : "failed";
    }
    const refused = result.value.problems;
    setProblems(new Map(refused.map(({ field, code }) => [field, code])));
    return refused.length === 0 ? "done" : "kept";
  };
  return {
    fields:
      known.data === null ? (
        known.error === null ? (
          <Spinner size="sm" tone="muted" />
        ) : (
          <Unread onRetry={known.refresh} />
        )
      ) : (
        <Fields
          environmentId={environmentId}
          pause={pause}
          step={step}
          known={known.data}
          draft={draft}
          problems={problems}
          onProblem={(field, code) => {
            setProblems((before) => {
              const next = new Map(before);
              if (code === null) next.delete(field);
              else next.set(field, code);
              return next;
            });
          }}
          onDraft={props.onDraft}
        />
      ),
    send: isChanged ? send : null,
    isChoosing: draft?.isChoosing === true,
  };
}

function Unread(props: { readonly onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <p>
        <T>What the step was going to write could not be read.</T>
      </p>
      <Button size="sm" variant="outline" onClick={props.onRetry}>
        <T>Try again</T>
      </Button>
    </div>
  );
}

function Fields(props: {
  readonly environmentId: EnvironmentId;
  readonly pause: { readonly id: AutomationId; readonly runId: string; readonly pausedAt: string };
  readonly step: AutomationStep;
  readonly known: AutomationStepToFix;
  readonly draft: StepDraft | undefined;
  readonly problems: ReadonlyMap<string, string>;
  readonly onProblem: (field: AutomationStepField, code: string | null) => void;
  readonly onDraft: ChangeDraft;
}) {
  const gt = useGT();
  const { draft, environmentId, known, step } = props;
  const kind = step.type === "pullRequest" ? "pullRequest" : "issue";
  const hidden = useWithheldField();
  const problemText = useProblemText(kind);
  const names = useNames(environmentId, known.project);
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
  const said = new Map([...props.problems].map(([field, code]) => [field, problemText(code)]));
  if (item?.isClosed === true && !said.has("item")) {
    said.set(
      "item",
      kind === "issue"
        ? gt`This issue is closed. The step is done on it all the same.`
        : gt`This pull request is closed. The step is done on it all the same.`,
    );
  }
  const { body, issueTitle, state, priority, labels, assignee } = values;
  const isChanged = Object.keys(draft?.values ?? {}).length > 0;
  return (
    <Missing value={said}>
      <div className="flex flex-col gap-4">
        {values.item === undefined ? null : (
          <ItemField
            environmentId={environmentId}
            kind={kind}
            project={project?.id ?? known.project}
            address={values.item}
            item={item}
            busy={draft?.isChoosing === true}
            onPick={(url) => void pick(url)}
          />
        )}
        {issueTitle === undefined ? null : (
          <Field label={gt`Title`} name="issueTitle">
            <Input
              value={hidden.shown(issueTitle)}
              aria-invalid={props.problems.has("issueTitle")}
              onChange={(event) =>
                change("issueTitle", {
                  issueTitle: hidden.typed(event.target.value, known.values.issueTitle),
                })
              }
            />
          </Field>
        )}
        {body === undefined ? null : (
          <Field
            label={
              issueTitle === undefined
                ? gt({ context: "what is written on an issue" })`Comment`
                : gt`Description`
            }
            name="body"
          >
            <Textarea
              value={hidden.shown(body)}
              aria-invalid={props.problems.has("body")}
              onChange={(event) =>
                change("body", { body: hidden.typed(event.target.value, known.values.body) })
              }
            />
          </Field>
        )}
        {state === undefined ? null : (
          <StateField
            label={gt`State`}
            name="state"
            value={state}
            options={names?.states}
            onChange={(next) => change("state", { state: next })}
          />
        )}
        {priority === undefined ? null : (
          <Choice
            label={gt`Priority`}
            name="priority"
            value={priority}
            options={[
              ["urgent", gt`Urgent`],
              ["high", gt`High`],
              ["medium", gt`Medium`],
              ["low", gt`Low`],
              ["none", gt`None`],
            ]}
            onChange={(next) => change("priority", { priority: next })}
          />
        )}
        {labels === undefined ? null : (
          <LabelsField
            label={gt`Labels`}
            name="labels"
            value={labels}
            options={names?.labels}
            onChange={(next) => change("labels", { labels: next })}
          />
        )}
        {assignee === undefined ? null : (
          <Field label={gt`Assignee`} name="assignee">
            <Input
              value={hidden.shown(assignee)}
              aria-invalid={props.problems.has("assignee")}
              onChange={(event) =>
                change("assignee", {
                  assignee: hidden.typed(event.target.value, known.values.assignee),
                })
              }
            />
          </Field>
        )}
        <p className="text-sm text-muted-foreground">
          <T>
            For this time only. For the next ones,{" "}
            <Link
              to="/automations/$environmentId/$automationId"
              params={{ environmentId, automationId: props.pause.id }}
              className="text-foreground underline underline-offset-4"
            >
              change the automation
            </Link>
            .
          </T>
        </p>
        {isChanged && known.isApproved === true ? (
          <p className="text-sm">
            {gt`This is not what was approved earlier in this run. If you resume, the corrected step is done without asking for approval again.`}
          </p>
        ) : null}
      </div>
    </Missing>
  );
}
