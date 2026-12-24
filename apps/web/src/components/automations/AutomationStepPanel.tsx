import type {
  Automation,
  AutomationGraph,
  AutomationProblem,
  AutomationRule,
  AutomationStep,
  AutomationTrigger,
  AutomationValue,
  EnvironmentId,
} from "@yunoo/contracts";
import { isAutomationReferencePart } from "@yunoo/contracts";
import { useGT, useLocale } from "gt-react";
import { PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { createContext, type ReactNode, use, useState } from "react";

import { automationEnvironment } from "~/state/automations";
import { useProjects } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import {
  Select,
  SelectButton,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { valueText } from "./automationStepText";

/** What started the run, to name the issue or the pull request a step acts on. */
const FROM_TRIGGER: AutomationValue = [{ ref: { step: "trigger", path: ["url"] } }];
const text = (value: string): AutomationValue => (value === "" ? [] : [{ text: value }]);
const fromTrigger = (value: AutomationValue | undefined) =>
  (value ?? []).some((part) => isAutomationReferencePart(part) && part.ref.step === "trigger");
const names = (value: string) =>
  value
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");

/** What the settings of the open step still need, by name, once it has been started. */
const Missing = createContext<ReadonlyMap<string, string>>(new Map());

/** What a setting still needs, in a sentence under it: no frame, no colour. */
function StillToFill(props: { readonly name: string | undefined }) {
  const missing = use(Missing);
  const said = props.name === undefined ? undefined : missing.get(props.name);
  return said === undefined ? null : <span className="text-xs text-muted-foreground">{said}</span>;
}

function Field(props: {
  readonly label: string;
  /** The setting it shows, as publishing names it. */
  readonly name?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">{props.label}</span>
        {props.children}
      </label>
      <StillToFill name={props.name} />
    </div>
  );
}

/** A whole number of at least one: it may be emptied to type another, and is checked on leaving. */
function NumberField(props: {
  readonly label: string;
  readonly name?: string;
  readonly value: number;
  readonly onChange: (value: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const valid = (text: string) => /^\d+$/.test(text.trim()) && Number(text) >= 1;
  return (
    <Field label={props.label} {...(props.name === undefined ? {} : { name: props.name })}>
      <Input
        type="number"
        min={1}
        value={typed ?? String(props.value)}
        onChange={(event) => {
          setTyped(event.target.value);
          if (valid(event.target.value)) props.onChange(Number(event.target.value));
        }}
        onBlur={() => setTyped(null)}
      />
    </Field>
  );
}

function Choice<V extends string>(props: {
  readonly label: string;
  readonly name?: string;
  readonly value: V | undefined;
  readonly options: ReadonlyArray<readonly [V, string]>;
  readonly onChange: (value: V) => void;
}) {
  const gt = useGT();
  return (
    <Field label={props.label} {...(props.name === undefined ? {} : { name: props.name })}>
      <Select
        value={props.value ?? ""}
        onValueChange={(value) => {
          const known = props.options.find(([option]) => option === value);
          if (known !== undefined) props.onChange(known[0]);
        }}
      >
        <SelectTrigger aria-label={props.label}>
          <SelectValue>
            {props.options.find(([option]) => option === props.value)?.[1] ?? (
              <span className="text-muted-foreground">{gt`Choose…`}</span>
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {props.options.map(([option, label]) => (
            <SelectItem key={option} value={option}>
              {label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </Field>
  );
}

/** The services of the server's projects, by project, as the editor read them. */
type Services = Automation["services"];

/** Whether a project's issues and pull requests are on the same host, as GitHub's are. */
const sameHost = (services: Services, project: string | undefined) => {
  const found = project === undefined ? undefined : services?.[project];
  return found !== undefined && found.issues !== null && found.issues === found.pullRequests;
};

/** The projects on the step's service: Linear's for a Linear step, GitHub's for GitHub. */
function ProjectChoice(props: {
  readonly environmentId: EnvironmentId;
  readonly value: string | undefined;
  readonly services?: Services;
  readonly kind?: "issues" | "pullRequests";
  readonly onChange: (project: string) => void;
}) {
  const gt = useGT();
  const kind = props.kind;
  const service =
    kind === undefined || props.value === undefined
      ? undefined
      : props.services?.[props.value]?.[kind];
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === props.environmentId &&
      project.isScratch !== true &&
      (kind === undefined ||
        project.id === props.value ||
        (service === undefined || service === null
          ? (props.services?.[project.id]?.[kind] ?? null) !== null
          : props.services?.[project.id]?.[kind] === service)),
  );
  return (
    <Choice
      label={gt`Project`}
      name="project"
      value={props.value}
      options={projects.map((project) => [project.id, project.title] as const)}
      onChange={props.onChange}
    />
  );
}

/**
 * Text written by hand. One that holds what an earlier step gives is shown, not edited: a letter
 * typed would drop that silently, so it is replaced only by asking to.
 */
function ValueField(props: {
  readonly label: string;
  readonly name?: string;
  readonly value: AutomationValue | undefined;
  readonly multiline?: boolean;
  readonly onChange: (value: AutomationValue) => void;
}) {
  const gt = useGT();
  const shown = valueText(props.value);
  const named = props.name === undefined ? {} : { name: props.name };
  if ((props.value ?? []).some(isAutomationReferencePart)) {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">{props.label}</span>
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">{shown}</p>
        <Button variant="ghost" size="sm" className="self-start" onClick={() => props.onChange([])}>
          {gt`Write instead`}
        </Button>
      </div>
    );
  }
  return (
    <Field label={props.label} {...named}>
      {props.multiline ? (
        <Textarea
          value={shown}
          onChange={(event) => props.onChange(text(event.target.value))}
          rows={4}
        />
      ) : (
        <Input value={shown} onChange={(event) => props.onChange(text(event.target.value))} />
      )}
    </Field>
  );
}

/** Which issue or pull request a step acts on: the one that started the run, or one named. */
function TargetField(props: {
  readonly label: string;
  readonly name: string;
  /** The trigger brings an item of this kind: "the one that started it" makes sense. */
  readonly fromTrigger: boolean;
  readonly startedLabel: string;
  readonly value: AutomationValue | undefined;
  readonly onChange: (value: AutomationValue) => void;
}) {
  const gt = useGT();
  const started =
    props.value !== undefined &&
    props.value.length === 1 &&
    props.value.some((part) => isAutomationReferencePart(part) && part.ref.step === "trigger");
  return (
    <div className="flex flex-col gap-2">
      <Choice
        label={props.label}
        // Said once: here for the trigger's item, under the address for one named.
        {...(started ? { name: props.name } : {})}
        value={started ? (props.fromTrigger ? "started" : undefined) : "named"}
        options={[
          ...(props.fromTrigger ? ([["started", props.startedLabel]] as const) : []),
          ["named", gt`One I name`],
        ]}
        onChange={(choice) => props.onChange(choice === "started" ? FROM_TRIGGER : [])}
      />
      {started ? null : (
        <ValueField
          label={gt`Its address`}
          name={props.name}
          value={props.value}
          onChange={props.onChange}
        />
      )}
    </div>
  );
}

/** The states and labels of a project's tracker, or null while they are not known. */
function useNames(environmentId: EnvironmentId, project: string | undefined) {
  return useEnvironmentQuery(
    project === undefined || project === ""
      ? null
      : automationEnvironment.names({ environmentId, input: { project } }),
  ).data;
}

/** A state the tracker has, chosen in its list; typed when the list did not come. */
function StateField(props: {
  readonly label: string;
  readonly name: string;
  readonly value: string | undefined;
  readonly options: ReadonlyArray<string> | null | undefined;
  readonly onChange: (value: string) => void;
}) {
  const options = props.options ?? [];
  if (options.length === 0) {
    return (
      <Field label={props.label} name={props.name}>
        <Input value={props.value ?? ""} onChange={(event) => props.onChange(event.target.value)} />
      </Field>
    );
  }
  // One no longer in the list stays shown, so the step does not change by itself.
  const known =
    props.value === undefined || options.includes(props.value)
      ? options
      : [props.value, ...options];
  return (
    <Choice
      label={props.label}
      name={props.name}
      value={props.value}
      options={known.map((option) => [option, option] as const)}
      onChange={props.onChange}
    />
  );
}

/** Labels the tracker has, chosen in its list with a search; typed when the list did not come. */
function LabelsField(props: {
  readonly label: string;
  readonly name?: string;
  readonly placeholder?: string;
  readonly value: ReadonlyArray<string>;
  readonly options: ReadonlyArray<string> | null | undefined;
  readonly onChange: (value: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  /** What is typed by hand, kept as typed, commas and all, until it is left or Enter. */
  const [typed, setTyped] = useState<string | null>(null);
  const options = props.options ?? [];
  const named = props.name === undefined ? {} : { name: props.name };
  if (options.length === 0) {
    const split = () => {
      if (typed !== null) props.onChange(names(typed));
      setTyped(null);
    };
    return (
      <Field label={props.label} {...named}>
        <Input
          value={typed ?? props.value.join(", ")}
          placeholder={props.placeholder}
          onChange={(event) => setTyped(event.target.value)}
          onBlur={split}
          onKeyDown={(event) => {
            if (event.key === "Enter") split();
          }}
        />
      </Field>
    );
  }
  const all = [...new Set([...props.value, ...options])];
  const items = all.filter((label) => label.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">{props.label}</span>
      <Combobox
        multiple
        items={items}
        filteredItems={items}
        filter={null}
        value={[...props.value]}
        onValueChange={(chosen) =>
          props.onChange(chosen.filter((each) => typeof each === "string"))
        }
      >
        <ComboboxTrigger render={<SelectButton aria-label={props.label} />}>
          {props.value.length === 0 ? (
            <span className="text-muted-foreground">{props.placeholder ?? gt`Choose…`}</span>
          ) : (
            props.value.join(", ")
          )}
        </ComboboxTrigger>
        <ComboboxPopup align="start" side="bottom" className="w-80">
          <ComboboxSearchInput
            aria-label={gt`Search a label`}
            placeholder={gt`Search`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ComboboxEmpty>{gt`No label matches.`}</ComboboxEmpty>
          <ComboboxList scrollAreaClassName="max-h-72">
            {items.map((label, index) => (
              <ComboboxItem key={label} index={index} value={label}>
                {label}
              </ComboboxItem>
            ))}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
      <StillToFill name={props.name} />
    </div>
  );
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;
const TIME_ZONES = Intl.supportedValuesOf("timeZone");

/** A time zone chosen in the list this computer knows, searched by city or region. */
function TimeZoneField(props: {
  readonly value: string;
  readonly onChange: (zone: string) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().replaceAll(" ", "_");
  const items = TIME_ZONES.filter((zone) => zone.toLowerCase().includes(words));
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">{gt`Time zone`}</span>
      <Combobox
        items={items}
        filteredItems={items}
        filter={null}
        autoHighlight
        value={props.value}
        onValueChange={(zone) => {
          if (typeof zone === "string") props.onChange(zone);
          setQuery("");
        }}
      >
        <ComboboxTrigger render={<SelectButton aria-label={gt`Time zone`} />}>
          {props.value.replaceAll("_", " ")}
        </ComboboxTrigger>
        <ComboboxPopup align="start" side="bottom" className="w-80">
          <ComboboxSearchInput
            aria-label={gt`Search a time zone`}
            placeholder={gt`Paris, New York, Tokyo…`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ComboboxEmpty>{gt`No time zone matches.`}</ComboboxEmpty>
          <ComboboxList scrollAreaClassName="max-h-72">
            {items.map((zone, index) => (
              <ComboboxItem key={zone} index={index} value={zone}>
                {zone.replaceAll("_", " ")}
              </ComboboxItem>
            ))}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
      <StillToFill name="timeZone" />
    </div>
  );
}

function TriggerFields(props: {
  readonly environmentId: EnvironmentId;
  readonly services?: Services;
  readonly trigger: AutomationTrigger | null;
  readonly onChange: (trigger: AutomationTrigger) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { trigger } = props;
  const triggerNames = useNames(
    props.environmentId,
    trigger !== null && "project" in trigger && typeof trigger.project === "string"
      ? trigger.project
      : undefined,
  );
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const kinds = [
    ["manual", gt`When I start it`],
    ["time", gt`At a time`],
    ["interval", gt`Over and over`],
    ["issueOpened", gt`A new issue`],
    ["issueChanged", gt`An issue changes`],
    ["pullRequestOpened", gt`A new pull request`],
  ] as const;
  const fresh = (type: (typeof kinds)[number][0]): AutomationTrigger => {
    const project = trigger !== null && "project" in trigger ? trigger.project : undefined;
    const at = project === undefined || typeof project !== "string" ? {} : { project };
    switch (type) {
      case "manual":
        return { type };
      case "time":
        return { type, time: "09:00", weekdays: [1], timeZone: zone };
      case "interval":
        return { type, everyMinutes: 60 };
      case "issueChanged":
        return { type, change: "state", ...at };
      default:
        return { type, ...at };
    }
  };
  const day = (weekday: number) =>
    new Intl.DateTimeFormat(locale, { weekday: "short" }).format(new Date(2000, 0, 2 + weekday));
  return (
    <div className="flex flex-col gap-4">
      <Choice
        label={gt`What starts it`}
        value={trigger?.type === "unsupported" ? undefined : trigger?.type}
        options={kinds}
        onChange={(type) => props.onChange(fresh(type))}
      />
      {trigger?.type === "time" ? (
        <>
          <Field label={gt`At`} name="time">
            <Input
              type="time"
              value={trigger.time ?? "09:00"}
              onChange={(event) => props.onChange({ ...trigger, time: event.target.value })}
            />
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-muted-foreground">{gt`On`}</span>
            <ToggleGroup
              multiple
              aria-label={gt`Days`}
              value={(trigger.weekdays ?? []).map(String)}
              onValueChange={(days) =>
                props.onChange({ ...trigger, weekdays: days.map(Number).toSorted() })
              }
            >
              {WEEKDAYS.map((weekday) => (
                <Toggle key={weekday} value={String(weekday)} size="sm">
                  {day(weekday)}
                </Toggle>
              ))}
            </ToggleGroup>
            {(trigger.weekdays ?? []).length === 0 ? (
              <span className="text-xs text-muted-foreground">{gt`No day chosen: every day.`}</span>
            ) : null}
          </div>
          <TimeZoneField
            value={trigger.timeZone ?? zone}
            onChange={(timeZone) => props.onChange({ ...trigger, timeZone })}
          />
        </>
      ) : null}
      {trigger?.type === "interval" ? (
        <NumberField
          label={gt`Every so many minutes`}
          name="everyMinutes"
          value={trigger.everyMinutes ?? 60}
          onChange={(everyMinutes) => props.onChange({ ...trigger, everyMinutes })}
        />
      ) : null}
      {trigger?.type === "issueOpened" ||
      trigger?.type === "issueChanged" ||
      trigger?.type === "pullRequestOpened" ? (
        <ProjectChoice
          environmentId={props.environmentId}
          value={trigger.project}
          services={props.services}
          kind={trigger.type === "pullRequestOpened" ? "pullRequests" : "issues"}
          onChange={(project) => props.onChange({ ...trigger, project })}
        />
      ) : null}
      {trigger?.type === "issueChanged" ? (
        <>
          <Choice
            label={gt`What changes`}
            name="change"
            value={trigger.change}
            options={[
              ["state", gt`Its state`],
              ["label", gt`A label added`],
              ["assignee", gt`Who it is assigned to`],
            ]}
            onChange={(change) => props.onChange({ ...trigger, change })}
          />
          <StateField
            label={
              trigger.change === "label"
                ? gt`The label`
                : trigger.change === "assignee"
                  ? gt`The login`
                  : gt`The state`
            }
            name="to"
            value={trigger.to}
            options={
              trigger.change === "label"
                ? triggerNames?.labels
                : trigger.change === "assignee"
                  ? null
                  : triggerNames?.states
            }
            onChange={(to) => props.onChange({ ...trigger, to })}
          />
        </>
      ) : null}
      {trigger?.type === "issueOpened" || trigger?.type === "pullRequestOpened" ? (
        <LabelsField
          label={gt`Only with these labels`}
          placeholder={gt`Any`}
          value={trigger.labels ?? []}
          options={triggerNames?.labels}
          onChange={(labels) => props.onChange({ ...trigger, labels })}
        />
      ) : null}
    </div>
  );
}

const OPERATORS = [
  "equals",
  "notEquals",
  "contains",
  "isEmpty",
  "isNotEmpty",
  "greaterThan",
  "lessThan",
] as const;

function StepFields(props: {
  readonly environmentId: EnvironmentId;
  readonly services?: Services;
  /** What kind of item the trigger brings, if any. */
  readonly brings: "issue" | "pullRequest" | null;
  readonly step: AutomationStep;
  readonly onChange: (step: AutomationStep) => void;
}) {
  const gt = useGT();
  const { step } = props;
  const stepNames = useNames(
    props.environmentId,
    "project" in step && typeof step.project === "string" ? step.project : undefined,
  );
  switch (step.type) {
    case "notify":
      return (
        <ValueField
          label={gt`The message`}
          name="message"
          multiline
          value={step.message}
          onChange={(message) => props.onChange({ ...step, message })}
        />
      );
    case "approval":
      return (
        <>
          <ValueField
            label={gt`The question`}
            name="question"
            multiline
            value={step.question}
            onChange={(question) => props.onChange({ ...step, question })}
          />
          <Field label={gt`The button that approves`}>
            <Input
              value={step.approveLabel ?? ""}
              placeholder={gt`Approve`}
              onChange={(event) => props.onChange({ ...step, approveLabel: event.target.value })}
            />
          </Field>
          <Field label={gt`The button that refuses`}>
            <Input
              value={step.refuseLabel ?? ""}
              placeholder={gt`Refuse`}
              onChange={(event) => props.onChange({ ...step, refuseLabel: event.target.value })}
            />
          </Field>
        </>
      );
    case "wait":
      return (
        <div className="flex gap-2">
          <NumberField
            label={gt`Wait`}
            name="duration"
            value={step.duration?.amount ?? 1}
            onChange={(amount) =>
              props.onChange({
                ...step,
                duration: { amount, unit: step.duration?.unit ?? "hours" },
              })
            }
          />
          <Choice
            label={gt`Unit`}
            value={step.duration?.unit}
            options={[
              ["minutes", gt`minutes`],
              ["hours", gt`hours`],
              ["days", gt`days`],
            ]}
            onChange={(unit) =>
              props.onChange({ ...step, duration: { amount: step.duration?.amount ?? 1, unit } })
            }
          />
        </div>
      );
    case "condition": {
      const setRule = (index: number, rule: AutomationRule) =>
        props.onChange({
          ...step,
          rules: step.rules.map((each, at) => (at === index ? rule : each)),
        });
      const operators = [
        ["equals", gt`is`],
        ["notEquals", gt`is not`],
        ["contains", gt`contains`],
        ["isEmpty", gt`is empty`],
        ["isNotEmpty", gt`is not empty`],
        ["greaterThan", gt`is more than`],
        ["lessThan", gt`is less than`],
      ] as const satisfies ReadonlyArray<readonly [(typeof OPERATORS)[number], string]>;
      return (
        <>
          <Choice
            label={gt`It takes the yes path when`}
            value={step.match ?? "all"}
            options={[
              ["all", gt`Every rule holds`],
              ["any", gt`One rule holds`],
            ]}
            onChange={(match) => props.onChange({ ...step, match })}
          />
          {step.rules.map((rule, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- rules have no id of their own
            <div key={index} className="flex flex-col gap-2 rounded-lg border p-3">
              <ValueField
                label={gt`This`}
                name={`rules.${index}.left`}
                value={rule.left}
                onChange={(left) => setRule(index, { ...rule, left })}
              />
              <Choice
                label={gt`Compared`}
                value={rule.operator ?? "equals"}
                options={operators}
                onChange={(operator) => setRule(index, { ...rule, operator })}
              />
              {rule.operator === "isEmpty" || rule.operator === "isNotEmpty" ? null : (
                <ValueField
                  label={gt`To this`}
                  name={`rules.${index}.right`}
                  value={rule.right}
                  onChange={(right) => setRule(index, { ...rule, right })}
                />
              )}
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() =>
                  props.onChange({ ...step, rules: step.rules.filter((_, at) => at !== index) })
                }
              >
                <XIcon />
                {gt`Remove this rule`}
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() =>
              props.onChange({
                ...step,
                rules: [...step.rules, { left: [], operator: "equals", right: [] }],
              })
            }
          >
            <PlusIcon />
            {gt`Add a rule`}
          </Button>
          <StillToFill name="rules" />
        </>
      );
    }
    case "issue": {
      // On a host that has both, a step goes from its issues to its pull requests and back.
      const both = sameHost(props.services, step.project);
      return (
        <>
          <ProjectChoice
            environmentId={props.environmentId}
            value={step.project}
            services={props.services}
            kind="issues"
            onChange={(project) => props.onChange({ ...step, project })}
          />
          <Choice
            label={gt`What it does`}
            name="action"
            value={step.action}
            options={[
              ["comment", gt`Comment on the issue`],
              ["setState", gt`Move the issue`],
              ["setPriority", gt`Set its priority`],
              ["replaceLabels", gt`Set its labels`],
              ["replaceAssignees", gt`Assign it`],
              ["create", gt`File an issue`],
              ["read", gt`Read the issue`],
              ...(both
                ? ([
                    ["pr:comment", gt`Comment on the pull request`],
                    ["pr:label", gt`Label it`],
                    ["pr:merge", gt`Merge it`],
                  ] as const)
                : []),
            ]}
            onChange={(action) =>
              props.onChange(
                action.startsWith("pr:")
                  ? {
                      id: step.id,
                      title: step.title,
                      type: "pullRequest",
                      action: action.slice(3),
                      // What means the same on both sides goes along: the text, the labels, the
                      // item named; the trigger's own item only if it is a pull request.
                      ...(step.project === undefined ? {} : { project: step.project }),
                      pullRequest:
                        props.brings === "pullRequest" || !fromTrigger(step.issue)
                          ? (step.issue ?? [])
                          : [],
                      ...(step.body === undefined ? {} : { body: step.body }),
                      ...(step.labels === undefined ? {} : { labels: step.labels }),
                    }
                  : { ...step, action },
              )
            }
          />
          {step.action === "create" ? (
            <ValueField
              label={gt`Its title`}
              name="issueTitle"
              value={step.issueTitle}
              onChange={(issueTitle) => props.onChange({ ...step, issueTitle })}
            />
          ) : (
            <TargetField
              label={gt`Which issue`}
              name="issue"
              fromTrigger={props.brings === "issue"}
              startedLabel={gt`The one that started it`}
              value={step.issue}
              onChange={(issue) => props.onChange({ ...step, issue })}
            />
          )}
          {step.action === "comment" || step.action === "create" ? (
            <ValueField
              label={step.action === "create" ? gt`Its description` : gt`The comment`}
              name="body"
              multiline
              value={step.body}
              onChange={(body) => props.onChange({ ...step, body })}
            />
          ) : null}
          {step.action === "setState" ? (
            <StateField
              label={gt`The state`}
              name="state"
              value={step.state}
              options={stepNames?.states}
              onChange={(state) => props.onChange({ ...step, state })}
            />
          ) : null}
          {step.action === "setPriority" ? (
            <Choice
              label={gt`The priority`}
              name="priority"
              value={step.priority}
              options={[
                ["urgent", gt`Urgent`],
                ["high", gt`High`],
                ["medium", gt`Medium`],
                ["low", gt`Low`],
                ["none", gt`None`],
              ]}
              onChange={(priority) => props.onChange({ ...step, priority })}
            />
          ) : null}
          {step.action === "replaceLabels" ? (
            <LabelsField
              label={gt`Its labels, in place of those it has`}
              name="labels"
              value={step.labels ?? []}
              options={stepNames?.labels}
              onChange={(labels) => props.onChange({ ...step, labels })}
            />
          ) : null}
          {step.action === "replaceAssignees" ? (
            <ValueField
              label={gt`Who, in place of those it has`}
              name="assignee"
              value={step.assignee}
              onChange={(assignee) => props.onChange({ ...step, assignee })}
            />
          ) : null}
        </>
      );
    }
    case "pullRequest": {
      const both = sameHost(props.services, step.project);
      return (
        <>
          <ProjectChoice
            environmentId={props.environmentId}
            value={step.project}
            services={props.services}
            kind="pullRequests"
            onChange={(project) => props.onChange({ ...step, project })}
          />
          <Choice
            label={gt`What it does`}
            name="action"
            value={step.action}
            options={[
              ["comment", gt`Comment on the pull request`],
              ["label", gt`Label it`],
              ["merge", gt`Merge it`],
              ["read", gt`Read the pull request`],
              ...(both
                ? ([
                    ["issue:comment", gt`Comment on the issue`],
                    ["issue:setState", gt`Move the issue`],
                    ["issue:create", gt`File an issue`],
                  ] as const)
                : []),
            ]}
            onChange={(action) =>
              props.onChange(
                action.startsWith("issue:")
                  ? {
                      id: step.id,
                      title: step.title,
                      type: "issue",
                      action: action.slice(6),
                      ...(step.project === undefined ? {} : { project: step.project }),
                      issue:
                        props.brings === "issue" || !fromTrigger(step.pullRequest)
                          ? (step.pullRequest ?? [])
                          : [],
                      ...(step.body === undefined ? {} : { body: step.body }),
                      ...(step.labels === undefined ? {} : { labels: step.labels }),
                    }
                  : { ...step, action },
              )
            }
          />
          <TargetField
            label={gt`Which pull request`}
            name="pullRequest"
            fromTrigger={props.brings === "pullRequest"}
            startedLabel={gt`The one that started it`}
            value={step.pullRequest}
            onChange={(pullRequest) => props.onChange({ ...step, pullRequest })}
          />
          {step.action === "comment" ? (
            <ValueField
              label={gt`The comment`}
              name="body"
              multiline
              value={step.body}
              onChange={(body) => props.onChange({ ...step, body })}
            />
          ) : null}
          {step.action === "label" ? (
            <LabelsField
              label={gt`The labels`}
              name="labels"
              value={step.labels ?? []}
              options={stepNames?.labels}
              onChange={(labels) => props.onChange({ ...step, labels })}
            />
          ) : null}
        </>
      );
    }
    case "workflow":
      return (
        <Field label={gt`The workflow`} name="workflow">
          <Input
            value={step.workflow ?? ""}
            onChange={(event) => props.onChange({ ...step, workflow: event.target.value })}
          />
        </Field>
      );
    default:
      return (
        <p className="text-sm text-muted-foreground">{gt`Update Yunoo to change this step.`}</p>
      );
  }
}

/** What publishing it would be refused for, said as the panel's settings name it. */
export function useProblemText() {
  const gt = useGT();
  return (problem: AutomationProblem) => {
    switch (problem.code) {
      case "noTrigger":
        return gt`Choose what starts it.`;
      case "required":
        return gt`Some of its settings are still empty.`;
      case "triggerGivesNoItem":
        return problem.detail === "pullRequest"
          ? gt`What starts it brings no pull request: name one.`
          : gt`What starts it brings no issue: name one.`;
      case "missingReference":
        return gt`An info it uses came from a step that was taken out.`;
      case "referenceNotBefore":
        return gt`An info it uses comes from a step that does not always run before it.`;
      case "loop":
        return gt`This step leads back to itself.`;
      case "duplicateStep":
        return gt`Two steps have the same name inside.`;
      case "missingStep":
        return gt`A link goes to a step that is no longer there.`;
      case "linkFromBranchless":
        return gt`This step has a single path, not “Yes” and “No”.`;
      case "tooManyLinks":
        return gt`This step goes on in two places at once.`;
      case "branchTaken":
        return gt`One of its paths goes on in two places at once.`;
      case "unreachable":
        return gt`Nothing leads to this step.`;
      case "branchRequired":
        return gt`Both its paths need a step or nothing, not a plain link.`;
      case "unknownTimeZone":
        return gt`This server does not know its time zone.`;
      case "unknownWorkflow":
        return gt`No workflow of this name runs on this server.`;
      case "needsTerminalAccess":
        return gt`Starting a workflow needs terminal access to this server.`;
      case "mergeNeedsApproval":
        return gt`A merge needs your approval before it, on every path.`;
      case "cannotWatch":
        return problem.detail === "to"
          ? gt`This state does not exist in the project's tracker.`
          : gt`Yunoo cannot watch this project's service for this yet.`;
      case "unsupported":
        return gt`It needs a newer version of Yunoo.`;
      default:
        return gt`It cannot be turned on like this yet.`;
    }
  };
}

/** The problems said under the setting they are about. */
const UNDER_A_FIELD: ReadonlySet<string> = new Set([
  "required",
  "triggerGivesNoItem",
  "unknownTimeZone",
  "unknownWorkflow",
  "cannotWatch",
]);

/** The settings of the trigger or of one step, in one column. */
export function AutomationStepPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly services?: Services;
  readonly graph: AutomationGraph;
  readonly selected: string;
  readonly title: string;
  readonly problems: ReadonlyArray<AutomationProblem>;
  /** Added a moment ago and not set yet: what it lacks is not held against it. */
  readonly fresh?: boolean;
  /** Shown, not changed: a newer version's step, or a device that may only look. */
  readonly readOnly?: boolean;
  readonly onChangeTrigger: (trigger: AutomationTrigger) => void;
  readonly onChangeStep: (step: AutomationStep) => void;
  readonly onRemove: (id: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const problemText = useProblemText();
  const step =
    props.selected === "trigger"
      ? null
      : (props.graph.steps.find((each) => each.id === props.selected) ?? null);
  // Nothing is held against a step just added, nor against a trigger not chosen yet.
  const mine =
    props.fresh === true || (step === null && props.graph.trigger === null)
      ? []
      : props.problems.filter((problem) => problem.step === props.selected);
  const missing = new Map(
    mine.flatMap((problem) =>
      problem.detail !== undefined && UNDER_A_FIELD.has(problem.code)
        ? [
            [
              problem.detail,
              problem.code === "required" ? gt`Still to fill in.` : problemText(problem),
            ] as const,
          ]
        : [],
    ),
  );
  const said = [
    ...new Set(mine.filter((problem) => !missing.has(problem.detail ?? "")).map(problemText)),
  ];
  return (
    <aside
      aria-label={gt`Settings of the step`}
      className="flex w-[400px] shrink-0 flex-col overflow-y-auto border-l bg-background"
    >
      <header className="flex items-start justify-between gap-2 border-b px-5 py-4">
        <h2 className="min-w-0 text-base font-semibold">{props.title}</h2>
        <Button variant="ghost" size="icon-sm" aria-label={gt`Close`} onClick={props.onClose}>
          <XIcon />
        </Button>
      </header>
      <div className="flex flex-col gap-4 px-5 py-4">
        {said.map((sentence) => (
          <p key={sentence} role="status" className="text-sm text-muted-foreground">
            {sentence}
          </p>
        ))}
        <Missing value={missing}>
          {/* Read only, every setting is shown and none takes a change. */}
          <fieldset
            disabled={props.readOnly}
            className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0"
          >
            {step === null ? (
              <TriggerFields
                environmentId={props.environmentId}
                services={props.services}
                trigger={props.graph.trigger}
                onChange={props.onChangeTrigger}
              />
            ) : (
              <>
                <Field label={gt`Name of the step`}>
                  <Input
                    value={step.title}
                    placeholder={props.title}
                    onChange={(event) => props.onChangeStep({ ...step, title: event.target.value })}
                  />
                </Field>
                <StepFields
                  environmentId={props.environmentId}
                  services={props.services}
                  brings={
                    props.graph.trigger?.type === "pullRequestOpened"
                      ? "pullRequest"
                      : props.graph.trigger?.type === "issueOpened" ||
                          props.graph.trigger?.type === "issueChanged"
                        ? "issue"
                        : null
                  }
                  step={step}
                  onChange={props.onChangeStep}
                />
                {props.readOnly ? null : (
                  <Button
                    variant="ghost-destructive"
                    size="sm"
                    className="mt-2 self-start"
                    onClick={() => props.onRemove(step.id)}
                  >
                    <Trash2Icon />
                    {gt`Take this step out`}
                  </Button>
                )}
              </>
            )}
          </fieldset>
        </Missing>
        {step === null ? (
          <p className="text-xs text-muted-foreground">
            {gt`What an automation does starts no other.`}
          </p>
        ) : null}
      </div>
    </aside>
  );
}
