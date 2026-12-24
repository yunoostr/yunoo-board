import { completeBotLayout } from "@yunoo/client-runtime/state/bots";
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
import { StillBotAvatar } from "../bots/BotAvatar";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  AnyBot,
  botIcon,
  botOf,
  BotRunLine,
  type BotStep,
  type BotStepRun,
  BotThreadLink,
  BotTools,
  type StepBots,
} from "./AutomationBotStep";
import type { CanvasNode, CanvasPath, Place } from "./automationCanvas.logic";
import type { StepText } from "./automationStepText";

/** A kind of step the "+" adds, made with an id the editor gives it. */
export interface StepChoice {
  readonly key: string;
  readonly label: string;
  /** What it works on, on the right: "Issues, comments". */
  readonly detail?: string | undefined;
  readonly Icon: ElementType<{ className?: string }>;
  /** A bot's face, in place of the icon and the label. */
  readonly face?: ReactNode;
  readonly section: "bots" | "apps" | "flow";
  readonly make: (id: string) => AutomationStep;
  /** Instead of adding a step, as "Reconnect" for an account that no longer answers. */
  readonly instead?: () => void;
}

/** The bots of the machine, each a step of its own; one to choose later when there is none. */
export function useBotChoices(bots: StepBots): ReadonlyArray<StepChoice> {
  const gt = useGT();
  if (bots.list.length === 0) {
    return [
      {
        key: "bot",
        label: gt`A bot`,
        Icon: AnyBot,
        section: "flow",
        make: (id) => ({ id, title: "", type: "bot", brief: [], answers: [] }),
      },
    ];
  }
  const { ungrouped, groups } = completeBotLayout(bots.list, bots.layout);
  return [...ungrouped, ...groups.flatMap((group) => group.botIds)].flatMap((botId) => {
    const bot = bots.list.find((each) => each.id === botId);
    if (bot === undefined) return [];
    return [
      {
        key: `bot:${bot.id}`,
        label: bot.name,
        Icon: botIcon(bots.environmentId, bot),
        face: <StillBotAvatar environmentId={bots.environmentId} bot={bot} size={24} />,
        section: "bots",
        make: (id) => ({ id, title: "", type: "bot", bot: bot.id, brief: [], answers: [] }),
      } satisfies StepChoice,
    ];
  });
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

const BOTS_SHOWN = 7;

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
  const [allBots, setAllBots] = useState(false);
  const words = query.trim().toLocaleLowerCase();
  const shown = props.choices.filter((choice) => choice.label.toLocaleLowerCase().includes(words));
  const choose = (choice: StepChoice) => {
    setOpen(false);
    setQuery("");
    if (choice.instead !== undefined) choice.instead();
    else props.onAdd(props.place, choice);
  };
  const bots = shown.filter((choice) => choice.section === "bots");
  const hidden = allBots ? 0 : Math.max(0, bots.length - BOTS_SHOWN);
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
            onClick={() => choose(choice)}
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
        {bots.length === 0 ? null : (
          <div role="group" aria-label={gt`A bot`} className="flex flex-col gap-1.5 py-1">
            <div className="px-2 text-xs text-muted-foreground">{gt`A bot`}</div>
            <div className="flex flex-wrap items-center gap-1 px-1 pb-1">
              {bots.slice(0, bots.length - hidden).map((choice) => (
                <button
                  key={choice.key}
                  type="button"
                  aria-label={choice.label}
                  className="flex size-8 items-center justify-center rounded-md hover:bg-accent focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => choose(choice)}
                >
                  {choice.face}
                </button>
              ))}
              {hidden === 0 ? null : (
                <button
                  type="button"
                  aria-label={gt`Show all the bots`}
                  className="flex h-8 items-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                  onClick={() => setAllBots(true)}
                >
                  {`+${hidden}`}
                </button>
              )}
            </div>
          </div>
        )}
        {bots.length > 0 && shown.length > bots.length ? <div className="mx-2 border-t" /> : null}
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

interface CardProps {
  readonly text: StepText;
  readonly id: string;
  readonly selected: boolean;
  readonly problem: boolean;
  /** In a try: what it did there, or null when the try did not go through it. */
  readonly tried?: { readonly step: AutomationTryStep | null; readonly line: string | null };
  readonly onSelect: () => void;
}

const wentThrough = ({ tried }: CardProps) => tried?.step !== null && tried?.step !== undefined;
/** The try ends on it: it could not, or it goes by an answer no bot gave yet. */
const stoppedAt = ({ tried }: CardProps) =>
  tried?.step?.outcome === "failed" || tried?.step?.needs !== undefined;

const cardLook = (props: CardProps) =>
  cn(
    "w-[300px] rounded-xl border bg-card text-left shadow-xs/5",
    props.selected && "border-primary ring-1 ring-primary",
    props.tried !== undefined && !wentThrough(props) && "opacity-50",
    wentThrough(props) && !stoppedAt(props) && !props.selected && "border-success/60",
  );

/** Whether the try went through a card, and whether something is missing there. */
function CardMarks(props: CardProps) {
  const gt = useGT();
  return (
    <>
      {!wentThrough(props) ? null : stoppedAt(props) ? (
        <TriangleAlertIcon
          role="img"
          aria-label={gt`The try stopped here`}
          className={cn(
            "size-4 shrink-0",
            props.tried?.step?.outcome === "failed"
              ? "text-destructive-foreground"
              : "text-warning-foreground",
          )}
        />
      ) : (
        <CircleCheckIcon
          role="img"
          aria-label={gt`The try went through it`}
          className="size-4 shrink-0 text-success"
        />
      )}
      {props.problem ? (
        <TriangleAlertIcon
          role="img"
          aria-label={gt`Something is missing`}
          className="size-4 shrink-0 text-warning-foreground"
        />
      ) : null}
    </>
  );
}

/** A bot's card: its face, its name and role, its brief, then its tools. */
function BotStepCard(
  props: CardProps & {
    readonly bots: StepBots;
    readonly step: BotStep;
    /** What it did on the newest run; null before one, and in a try. */
    readonly run: BotStepRun | null;
  },
) {
  const gt = useGT();
  const { bots, run, text, tried } = props;
  const bot = botOf(bots, props.step);
  const brief = tried?.step?.text ?? text.brief ?? "";
  return (
    <div className={cn(cardLook(props), "hover:border-foreground/20")}>
      <button
        type="button"
        data-step={props.id}
        aria-pressed={props.selected}
        onClick={props.onSelect}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-3.5 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center">
          {bot === undefined ? (
            <AnyBot size={36} />
          ) : (
            <StillBotAvatar environmentId={bots.environmentId} bot={bot} size={36} />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{text.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {tried?.line ??
              (run === null || run.status === "done" || run.status === "waiting" ? (
                text.line
              ) : (
                <BotRunLine name={bot?.name ?? text.name} run={run} />
              ))}
          </span>
        </span>
        <CardMarks {...props} />
        {brief === "" ? null : (
          <span className="line-clamp-2 w-full text-xs text-muted-foreground">{brief}</span>
        )}
        {bot === undefined ? null : <BotTools bots={bots} bot={bot} result={run?.result ?? null} />}
      </button>
      {run?.status === "waiting" && run.thread !== null ? (
        <BotThreadLink
          thread={run.thread}
          className="flex w-full rounded-t-none border-t px-3.5 py-2 text-warning-foreground"
        >
          <span className="min-w-0 flex-1 truncate">
            {gt`${{ name: bot?.name ?? text.name }} is waiting for your answer`}
          </span>
        </BotThreadLink>
      ) : null}
    </div>
  );
}

/** One card: its logo, its name, what it does, and whether something is missing. */
function StepCard(props: CardProps) {
  const { text, tried } = props;
  const held = tried?.step?.outcome === "held" ? (tried.step.text ?? "") : "";
  return (
    <button
      type="button"
      data-step={props.id}
      aria-pressed={props.selected}
      onClick={props.onSelect}
      className={cn(
        cardLook(props),
        "flex flex-wrap items-center gap-3 px-3.5 py-3 hover:border-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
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
      <CardMarks {...props} />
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
  readonly bots: StepBots;
  /** What a bot's step did on the newest run, by step id. */
  readonly runOf: (id: string) => BotStepRun | null;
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
  const card: CardProps = {
    id: node.id,
    text: props.textOf(node),
    selected: props.selected === node.id,
    problem: props.problems.has(node.id),
    ...(props.tried === undefined ? {} : { tried: props.tried(node) }),
    onSelect: () => props.onSelect(node.id),
  };
  return (
    <div className="flex flex-col items-center">
      {node.step?.type === "bot" ? (
        <BotStepCard
          {...card}
          bots={props.bots}
          step={node.step}
          run={props.tried === undefined ? props.runOf(node.id) : null}
        />
      ) : (
        <StepCard {...card} />
      )}
      {below}
    </div>
  );
}
