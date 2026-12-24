import type { AutomationStep, AutomationTryStep } from "@yunoo/contracts";
import { useGT } from "gt-react";
import {
  CircleCheckIcon,
  HourglassIcon,
  InboxIcon,
  PlusIcon,
  SearchIcon,
  SplitIcon,
  TriangleAlertIcon,
  UserCheckIcon,
} from "lucide-react";
import { type ElementType, type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import type { CanvasNode, CanvasPath, Place } from "./automationCanvas.logic";
import type { StepText } from "./automationStepText";

/** A kind of step the "+" adds, made with an id the editor gives it. */
export interface StepChoice {
  readonly key: string;
  readonly label: string;
  /** What it works on, on the right: "Issues, comments". */
  readonly detail?: string | undefined;
  readonly Icon: ElementType<{ className?: string }>;
  readonly section: "apps" | "flow";
  readonly make: (id: string) => AutomationStep;
  /** Instead of adding a step, as "Reconnect" for an account that no longer answers. */
  readonly instead?: () => void;
}

/** The steps any automation can add: two paths, a wait, an approval, a message. */
export function useFlowChoices(): ReadonlyArray<StepChoice> {
  const gt = useGT();
  return [
    {
      key: "condition",
      label: gt`Two paths, by a rule`,
      Icon: SplitIcon,
      section: "flow",
      make: (id) => ({ id, title: "", type: "condition", rules: [] }),
    },
    {
      key: "wait",
      label: gt`Wait`,
      Icon: HourglassIcon,
      section: "flow",
      make: (id) => ({ id, title: "", type: "wait", duration: { amount: 1, unit: "hours" } }),
    },
    {
      key: "approval",
      label: gt`Ask for my approval`,
      Icon: UserCheckIcon,
      section: "flow",
      make: (id) => ({ id, title: "", type: "approval", question: [] }),
    },
    {
      key: "notify",
      label: gt`Notify me in Yunoo`,
      Icon: InboxIcon,
      section: "flow",
      make: (id) => ({ id, title: "", type: "notify", message: [] }),
    },
  ];
}

/** The "+" that adds a step at a place: its menu searches the kinds of steps. */
function AddStep(props: {
  readonly place: Place;
  /** Says where it adds: after which step, on which path. */
  readonly label: string;
  readonly choices: ReadonlyArray<StepChoice>;
  readonly onAdd: (place: Place, choice: StepChoice) => void;
  /** On a link it shows on hover and focus; at a path's end it always shows. */
  readonly onLink?: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const words = query.trim().toLocaleLowerCase();
  const shown = props.choices.filter((choice) => choice.label.toLocaleLowerCase().includes(words));
  const section = (name: StepChoice["section"], title: string | null) => {
    const choices = shown.filter((choice) => choice.section === name);
    if (choices.length === 0) return null;
    return (
      <div className="flex flex-col py-1">
        {title === null ? null : (
          <div className="px-2 pb-1 text-xs text-muted-foreground">{title}</div>
        )}
        {choices.map((choice) => (
          <button
            key={choice.key}
            type="button"
            className="flex items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            onClick={() => {
              setOpen(false);
              setQuery("");
              if (choice.instead !== undefined) choice.instead();
              else props.onAdd(props.place, choice);
            }}
          >
            <choice.Icon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{choice.label}</span>
            {choice.detail === undefined ? null : (
              <span className="shrink-0 text-xs text-muted-foreground">{choice.detail}</span>
            )}
          </button>
        ))}
      </div>
    );
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={props.label}
            className={cn(
              "relative z-10 flex h-7 items-center justify-center gap-1.5 rounded-md border bg-background text-muted-foreground hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              props.onLink ? "w-7" : "px-2 text-xs",
              props.onLink && !open && "opacity-0 group-hover/link:opacity-100",
            )}
          />
        }
      >
        <PlusIcon className="size-4" />
        {/* At a path's end it says what it does; on a link it stays a small "+". */}
        {props.onLink ? null : <span aria-hidden>{gt`Add a step`}</span>}
      </PopoverTrigger>
      <PopoverPopup align="start" side="right" className="w-80">
        <label className="mb-1 flex items-center gap-2 rounded-md bg-muted/50 px-2 py-1.5">
          <SearchIcon aria-hidden className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={gt`Search a step`}
            aria-label={gt`Search a step`}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
        </label>
        {section("apps", gt`Your apps`)}
        {shown.some((choice) => choice.section === "apps") ? (
          <div className="mx-2 border-t" />
        ) : null}
        {section("flow", null)}
        {shown.length === 0 ? (
          <p className="px-2 py-2 text-sm text-muted-foreground">{gt`No step matches.`}</p>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

/** One card: its logo, its name, what it does, and whether something is missing. */
function StepCard(props: {
  readonly text: StepText;
  readonly id: string;
  readonly selected: boolean;
  readonly problem: boolean;
  /** In a try: what it did there, or null when the try did not go through it. */
  readonly tried?: { readonly step: AutomationTryStep | null; readonly line: string | null };
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  const { text, tried } = props;
  const went = tried?.step !== null && tried?.step !== undefined;
  const failed = tried?.step?.outcome === "failed";
  const held = tried?.step?.outcome === "held" ? (tried.step.text ?? "") : "";
  return (
    <button
      type="button"
      data-step={props.id}
      aria-pressed={props.selected}
      onClick={props.onSelect}
      className={cn(
        "flex w-[300px] flex-wrap items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left shadow-xs/5 hover:border-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.selected && "border-primary ring-1 ring-primary",
        tried !== undefined && !went && "opacity-50",
        went && !failed && !props.selected && "border-success/60",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex size-10 shrink-0 items-center justify-center rounded-lg border bg-background [&_svg]:size-5",
          text.logo ? "text-foreground" : "text-muted-foreground",
        )}
      >
        <text.Icon />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{text.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {tried?.line ?? text.line}
        </span>
      </span>
      {went ? (
        failed ? (
          <TriangleAlertIcon
            role="img"
            aria-label={gt`The try stopped here`}
            className="size-4 shrink-0 text-destructive-foreground"
          />
        ) : (
          <CircleCheckIcon
            role="img"
            aria-label={gt`The try went through it`}
            className="size-4 shrink-0 text-success"
          />
        )
      ) : null}
      {props.problem ? (
        <TriangleAlertIcon
          role="img"
          aria-label={gt`Something is missing`}
          className="size-4 shrink-0 text-warning-foreground"
        />
      ) : null}
      {held === "" ? null : (
        <span className="line-clamp-2 w-full whitespace-pre-wrap border-t pt-2 text-xs text-muted-foreground">
          {held}
        </span>
      )}
    </button>
  );
}

const Line = (props: { readonly className?: string }) => (
  <div aria-hidden className={cn("w-px bg-border", props.className)} />
);

export interface CanvasProps {
  readonly selected: string | null;
  readonly problems: ReadonlySet<string>;
  /** Nothing is added: no "+". */
  readonly readOnly?: boolean;
  /** What a "+" at this place says to a screen reader. */
  readonly afterName: (place: Place) => string;
  /** In a try, what each step did there, by step id; absent outside one. */
  readonly tried?: (node: CanvasNode) => {
    readonly step: AutomationTryStep | null;
    readonly line: string | null;
  };
  readonly choices: ReadonlyArray<StepChoice>;
  readonly textOf: (node: CanvasNode) => StepText;
  readonly nameOf: (step: AutomationStep) => string;
  readonly onSelect: (id: string) => void;
  readonly onAdd: (place: Place, choice: StepChoice) => void;
}

/** A path out of a step: the link and the step under it, a step it joins, or its "+". */
function PathView(props: CanvasProps & { readonly path: CanvasPath }) {
  const gt = useGT();
  const { path } = props;
  if (path.kind === "end") {
    return (
      <div className="flex flex-col items-center">
        <Line className="h-6" />
        {props.readOnly ? null : (
          <AddStep
            place={path.place}
            label={props.afterName(path.place)}
            choices={props.choices}
            onAdd={props.onAdd}
          />
        )}
      </div>
    );
  }
  if (path.kind === "joins") {
    return (
      <div className="flex flex-col items-center">
        <Line className="h-6" />
        <span className="rounded-md border border-dashed px-2 py-1 text-xs text-muted-foreground">
          {gt`Goes on with “${{ name: props.nameOf(path.step) }}”`}
        </span>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center">
      {/* One unbroken line, the "+" over its middle. */}
      <div className="group/link relative flex h-14 flex-col items-center justify-center">
        <Line className="absolute inset-y-0" />
        {props.readOnly ? null : (
          <AddStep
            place={path.place}
            label={props.afterName(path.place)}
            choices={props.choices}
            onAdd={props.onAdd}
            onLink
          />
        )}
      </div>
      <NodeView {...props} node={path.node} />
    </div>
  );
}

/** A step and everything under it; a branching step's two paths side by side. */
export function NodeView(props: CanvasProps & { readonly node: CanvasNode }) {
  const gt = useGT();
  const { node } = props;
  const [first, second] = node.paths;
  let below: ReactNode = null;
  if (node.paths.length === 2 && first !== undefined && second !== undefined) {
    const branch = (path: CanvasPath, label: string, side: "left" | "right") => (
      <div className="relative flex flex-col items-center">
        {/* Half of the rounded bar that joins the two paths, from the gap down to this one. */}
        <div
          aria-hidden
          className={cn(
            "absolute top-0 h-4 border-t",
            side === "left"
              ? "left-1/2 -right-6 rounded-tl-xl border-l"
              : "-left-6 right-1/2 rounded-tr-xl border-r",
          )}
        />
        <div aria-hidden className="h-4" />
        <span className="text-xs text-muted-foreground">{label}</span>
        <PathView {...props} path={path} />
      </div>
    );
    below = (
      <div className="flex flex-col items-center">
        <Line className="h-6" />
        <div className="flex items-start gap-12">
          {branch(first, gt`Yes`, "left")}
          {branch(second, gt`No`, "right")}
        </div>
      </div>
    );
  } else if (first !== undefined) {
    below = <PathView {...props} path={first} />;
  }
  return (
    <div className="flex flex-col items-center">
      <StepCard
        id={node.id}
        text={props.textOf(node)}
        selected={props.selected === node.id}
        problem={props.problems.has(node.id)}
        {...(props.tried === undefined ? {} : { tried: props.tried(node) })}
        onSelect={() => props.onSelect(node.id)}
      />
      {below}
    </div>
  );
}
