import { completeBotLayout } from "@yunoo/client-runtime/state/bots";
import type { AutomationStep, AutomationTryStep } from "@yunoo/contracts";
import { useGT } from "gt-react";
import {
  CheckIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CodeIcon,
  HourglassIcon,
  InboxIcon,
  LoaderCircleIcon,
  MaximizeIcon,
  MinusIcon,
  PlusIcon,
  SearchIcon,
  SplitIcon,
  ShieldOffIcon,
  TriangleAlertIcon,
  UserCheckIcon,
  XIcon,
} from "lucide-react";
import {
  type ElementType,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { StillBotAvatar } from "../bots/BotAvatar";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { useAppFrame } from "../new-design/appFrameSlots";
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
  botNameOf,
} from "./AutomationBotStep";
import type { CanvasNode, CanvasPath, Place } from "./automationCanvas.logic";
import type { RanState } from "./automationRun.logic";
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

/**
 * The steps any automation can add: two paths, a wait, an approval, a message; and a workflow
 * written in code, where there is one that the person may start.
 */
export function useFlowChoices(canStartWorkflow: boolean): ReadonlyArray<StepChoice> {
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
    ...(canStartWorkflow
      ? [
          {
            key: "workflow",
            label: gt`Run a workflow`,
            Icon: CodeIcon,
            section: "flow",
            make: (id) => ({ id, title: "", type: "workflow" }),
          } satisfies StepChoice,
        ]
      : []),
  ];
}

const BOTS_SHOWN = 7;

/** The "+" that adds a step at a place: its menu searches the kinds of steps. */
export function AddStep(props: {
  readonly place: Place;
  /** Says where it adds: after which step, on which path. */
  readonly label: string;
  readonly choices: ReadonlyArray<StepChoice>;
  readonly onAdd: (place: Place, choice: StepChoice) => void;
  /** On a link it shows on hover and focus; at a path's end it always shows. */
  readonly onLink?: boolean;
  /** The new design's: a "+" alone, at the end of a path too. */
  readonly isSmall?: boolean;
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
              props.onLink ? "w-7" : "shrink-0 px-2 text-xs whitespace-nowrap",
              props.onLink && !open && "opacity-0 group-hover/link:opacity-100",
              props.isSmall &&
                "size-5.5 rounded-nd-control border-nd-line-selected bg-nd-raised px-0 text-nd-text-muted [&_svg]:size-3",
            )}
          />
        }
      >
        <PlusIcon className="size-4" />
        {/* At a path's end it says what it does; on a link it stays a small "+". */}
        {props.onLink || props.isSmall ? null : <span aria-hidden>{gt`Add a step`}</span>}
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

/** What a past run, or one going on, did with a card. */
export interface RanCard {
  readonly state: RanState;
  /** What came of it, in place of what it does; null to keep that. */
  readonly line: string | null;
  /** What a bot answered, a line each. */
  readonly answers: ReadonlyArray<string>;
}

/** Who added or changed a card, on the page that reviews a change. */
export interface CardMark {
  readonly kind: "added" | "changed";
  /** In words, above the card. */
  readonly label: string;
}

export interface CardProps {
  readonly text: StepText;
  readonly id: string;
  readonly selected: boolean;
  /** Something holds the automation back there. */
  readonly problem: boolean;
  /** In a try: what it did there, or null when the try did not go through it. */
  readonly tried?: { readonly step: AutomationTryStep | null; readonly line: string | null };
  /** On the page of a run, what it did there. */
  readonly ran?: RanCard;
  readonly mark?: CardMark | undefined;
  readonly onSelect: () => void;
}

const RAN_BORDER: Readonly<Record<RanState, string>> = {
  none: "",
  cut: "",
  running: "border-info/60",
  waiting: "border-warning/60",
  done: "border-success/60",
  failed: "border-destructive/60",
};

const wentThrough = ({ tried }: CardProps) => tried?.step !== null && tried?.step !== undefined;
/** The try ends on it, or cannot say what it does: that goes by what only a run gives. */
const stoppedAt = ({ tried }: CardProps) =>
  tried?.step?.outcome === "failed" || tried?.step?.needs !== undefined;

const cardLook = (props: CardProps) =>
  cn(
    "w-[300px] rounded-xl border bg-card text-left shadow-xs/5",
    props.selected && "border-primary ring-1 ring-primary",
    ((props.tried !== undefined && !wentThrough(props)) || props.ran?.state === "none") &&
      "opacity-50",
    props.ran !== undefined && !props.selected && RAN_BORDER[props.ran.state],
    wentThrough(props) && !stoppedAt(props) && !props.selected && "border-success/60",
    props.mark?.kind === "added" && "border-dashed",
    props.mark !== undefined &&
      !props.selected &&
      (props.mark.kind === "added" ? "border-success/60" : "border-info/60"),
  );

/** Where a run stands on a card. */
function RanMark(props: { readonly state: RanState }) {
  const gt = useGT();
  const disc = "flex size-5 shrink-0 items-center justify-center rounded-full text-white";
  switch (props.state) {
    case "done":
      return (
        <span role="img" aria-label={gt`Done`} className={cn(disc, "bg-success")}>
          <CheckIcon aria-hidden className="size-3.5" strokeWidth={3} />
        </span>
      );
    case "failed":
      return (
        <span role="img" aria-label={gt`It stopped here`} className={cn(disc, "bg-destructive")}>
          <XIcon aria-hidden className="size-3.5" strokeWidth={3} />
        </span>
      );
    case "running":
      return (
        <LoaderCircleIcon
          role="img"
          aria-label={gt`Going on now`}
          className="size-5 shrink-0 text-info motion-safe:animate-spin"
        />
      );
    case "waiting":
      return (
        <HourglassIcon
          role="img"
          aria-label={gt`Waiting`}
          className="size-4 shrink-0 text-warning-foreground"
        />
      );
    default:
      return null;
  }
}

/** Whether the try went through a card, and whether something is missing there. */
export function CardMarks(props: CardProps) {
  const gt = useGT();
  return (
    <>
      {props.ran === undefined ? null : <RanMark state={props.ran.state} />}
      {!wentThrough(props) ? null : props.tried?.step?.outcome === "failed" ? (
        <TriangleAlertIcon
          role="img"
          aria-label={gt`The try stopped here`}
          className="size-4 shrink-0 text-destructive-foreground"
        />
      ) : stoppedAt(props) ? (
        <CircleDashedIcon
          role="img"
          aria-label={gt`Not known in advance`}
          className="size-4 shrink-0 text-muted-foreground"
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
  const { bots, ran, run, text, tried } = props;
  const bot = botOf(bots, props.step);
  const botName = botNameOf(bots, props.step) ?? text.name;
  const brief = ran === undefined ? (tried?.step?.text ?? text.brief ?? "") : "";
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
          <span
            className={cn(
              "block truncate text-xs text-muted-foreground",
              ran?.state === "failed" && "text-destructive-foreground",
            )}
          >
            {ran?.line ??
              tried?.line ??
              (run === null || run.status === "done" || run.status === "waiting" ? (
                text.line
              ) : (
                <BotRunLine name={botName} run={run} />
              ))}
          </span>
        </span>
        <CardMarks {...props} />
        {brief === "" ? null : (
          <span className="line-clamp-2 w-full text-xs text-muted-foreground">{brief}</span>
        )}
        {bot === undefined ? null : <BotTools bots={bots} bot={bot} result={run?.result ?? null} />}
        {(ran?.answers ?? []).map((answer) => (
          <span key={answer} className="w-full truncate text-xs">
            {answer}
          </span>
        ))}
      </button>
      {run?.status === "waiting" && run.thread !== null ? (
        <BotThreadLink
          thread={run.thread}
          className="flex w-full rounded-t-none border-t px-3.5 py-2 text-warning-foreground"
        >
          <span className="min-w-0 flex-1 truncate">
            {gt`${{ name: botName }} is waiting for your answer`}
          </span>
        </BotThreadLink>
      ) : null}
    </div>
  );
}

/** One card: its logo, its name, what it does, and whether something is missing. */
function StepCard(props: CardProps) {
  const { ran, text, tried } = props;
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
        <span
          className={cn(
            "block truncate text-xs text-muted-foreground",
            ran?.state === "failed" && "text-destructive-foreground",
          )}
        >
          {ran?.line ?? tried?.line ?? text.line}
        </span>
        {text.access === undefined ? null : (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <ShieldOffIcon aria-hidden className="size-3 shrink-0" />
            {text.access}
          </span>
        )}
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

/** The colour of a link a run took; of one it did not, a faded dash. */
const ranLink = (state: RanState | undefined) =>
  state === undefined
    ? ""
    : state === "none"
      ? "border-dashed border-muted-foreground/40"
      : state === "failed"
        ? "border-destructive"
        : "border-success";

const Line = (props: {
  readonly className?: string;
  readonly ran?: RanState | undefined;
  /** It leads to a step the reviewed change adds. */
  readonly added?: boolean;
}) => (
  <div
    aria-hidden
    className={cn(
      "w-0 border-l",
      props.ran !== undefined && props.ran !== "none" && "border-l-2",
      ranLink(props.ran),
      props.added === true && "border-dashed border-success",
      props.className,
    )}
  />
);

export interface CanvasProps {
  readonly selected: string | null;
  /** The steps that hold the automation back. */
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
  /** On the page of a run, what it did with each step and each link; absent elsewhere. */
  readonly ran?: {
    readonly card: (node: CanvasNode) => RanCard;
    readonly link: (place: Place) => RanState;
  };
  /** On the page that reviews a change, the steps it adds or changes, by step id. */
  readonly marks?: ReadonlyMap<string, CardMark>;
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
  const ran = props.ran?.link(path.place);
  if (path.kind === "end") {
    // Under a last step to look at nothing follows; a path with no step still shows.
    if ((ran !== undefined || props.readOnly) && path.place.branch === undefined) return null;
    return (
      <div className="flex flex-col items-center">
        <Line className="h-6" ran={ran} />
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
        <Line className="h-6" ran={ran} />
        <span
          className={cn(
            "max-w-[300px] rounded-md border border-dashed px-2 py-1 text-center text-xs wrap-anywhere text-muted-foreground",
            ran === "none" && "opacity-50",
          )}
        >
          {gt`Goes on with “${{ name: props.nameOf(path.step) }}”`}
        </span>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center">
      {/* One unbroken line, the "+" over its middle. */}
      <div className="group/link relative flex h-14 flex-col items-center justify-center">
        <Line
          className="absolute inset-y-0"
          ran={ran}
          added={props.marks?.get(path.node.id)?.kind === "added"}
        />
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
    const branch = (path: CanvasPath, label: string, side: "left" | "right") => {
      const ran = props.ran?.link(path.place);
      const taken = ran !== undefined && ran !== "none";
      return (
        <div className="relative flex flex-col items-center">
          {/* Half of the rounded bar that joins the two paths, from the gap down to this one. */}
          <div
            aria-hidden
            className={cn(
              "absolute top-0 h-4 border-t",
              side === "left"
                ? "left-1/2 -right-6 rounded-tl-xl border-l"
                : "-left-6 right-1/2 rounded-tr-xl border-r",
              taken &&
                (side === "left" ? "z-10 border-t-2 border-l-2" : "z-10 border-t-2 border-r-2"),
              ranLink(ran),
            )}
          />
          <div aria-hidden className="h-4" />
          <span
            className={cn(
              "text-xs text-muted-foreground",
              taken && ran !== "failed" && "text-success-foreground",
            )}
          >
            {label}
          </span>
          <PathView {...props} path={path} />
        </div>
      );
    };
    // Red or green down to the path it took; not taken before the step decided.
    const trunk = [first, second]
      .flatMap((path) => props.ran?.link(path.place) ?? [])
      .reduce<RanState | undefined>(
        (known, state) => (known === undefined || known === "none" ? state : known),
        undefined,
      );
    below = (
      <div className="flex flex-col items-center">
        <Line className="h-6" ran={trunk} />
        <div className="flex items-start gap-12">
          {branch(first, gt`Yes`, "left")}
          {branch(second, gt`No`, "right")}
        </div>
      </div>
    );
  } else if (first !== undefined) {
    below = <PathView {...props} path={first} />;
  }
  const mark = props.marks?.get(node.id);
  const card: CardProps = {
    id: node.id,
    mark,
    text: props.textOf(node),
    selected: props.selected === node.id,
    problem: props.problems.has(node.id),
    ...(props.tried === undefined ? {} : { tried: props.tried(node) }),
    ...(props.ran === undefined ? {} : { ran: props.ran.card(node) }),
    onSelect: () => props.onSelect(node.id),
  };
  return (
    <div className="flex flex-col items-center">
      <div className="relative">
        {mark === undefined ? null : (
          <span
            className={cn(
              "absolute start-1 end-[calc(50%+8px)] bottom-full mb-1 truncate text-xs",
              mark.kind === "added" ? "text-success-foreground" : "text-info-foreground",
            )}
          >
            {mark.label}
          </span>
        )}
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
      </div>
      {below}
    </div>
  );
}

const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25] as const;
/** The smallest zoom a canvas opens at: its cards are still read. */
const READABLE = 0.75;
/** The width of a card, as `cardLook` gives it, and as the new design draws it. */
const CARD = 300;
const FRAMED_CARD = 256;
/** The most space left on each side of steps wider than the view, in pixels. */
const AROUND = 64;
/** The least space between a step kept in view and the edge of the view, in pixels. */
const EDGE = 16;
/** The same at the bottom, where the zoom is. */
const ABOVE_ZOOM = 72;
/** The width the steps take, whatever the view they are in and the space beside them. */
const widthOf = (steps: HTMLElement) =>
  Math.max(0, ...Array.from(steps.children, (each) => (each as HTMLElement).offsetWidth));

/** What is looked at along one axis: this point of the steps, this far into the view. */
interface ViewPlace {
  /** From the trigger's middle sideways, from the top down, in pixels at 100 %. */
  readonly point: number;
  /** 0 at the start of the view, 1 at its end. */
  readonly at: number;
}
/** What a list of cards covers, in pixels from the start of what `box` scrolls. */
const spanOf = (cards: ReadonlyArray<Element>, box: HTMLElement) => {
  const view = box.getBoundingClientRect();
  const rects = cards.map((card) => card.getBoundingClientRect());
  const [x, y] = [box.scrollLeft - view.left, box.scrollTop - view.top];
  return {
    x: [
      Math.min(...rects.map((each) => each.left)) + x,
      Math.max(...rects.map((each) => each.right)) + x,
    ],
    y: [
      Math.min(...rects.map((each) => each.top)) + y,
      Math.max(...rects.map((each) => each.bottom)) + y,
    ],
  } as const;
};
/** The scroll nearest to `scroll` that shows all of a span, when the view has room for it. */
const showing = (scroll: number, from: number, to: number, view: number) =>
  to - from > view ? scroll : Math.min(from, Math.max(to - view, scroll));

/** Where it opens: on the trigger. */
const MIDDLE: ViewPlace = { point: 0, at: 0.5 };
const TOP: ViewPlace = { point: 0, at: 0 };

/** Moves the view with the pointer that holds its surface. A step or a "+" keeps its click. */
function dragView(event: PointerEvent<HTMLDivElement>) {
  const box = event.currentTarget;
  const isOnSurface = event.target instanceof Element && event.target.closest("button") === null;
  if (event.button !== 0 || event.pointerType === "touch" || !isOnSurface) return;
  const from = { x: event.clientX + box.scrollLeft, y: event.clientY + box.scrollTop };
  const move = ({ clientX, clientY }: globalThis.PointerEvent) =>
    box.scrollTo({ left: from.x - clientX, top: from.y - clientY });
  const stop = () => {
    box.removeEventListener("pointermove", move);
    box.removeEventListener("pointerup", stop);
    box.removeEventListener("pointercancel", stop);
  };
  box.setPointerCapture(event.pointerId);
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", stop);
  box.addEventListener("pointercancel", stop);
}

/** The dotted surface the steps are drawn on, with its zoom. */
export function CanvasView(props: {
  readonly canvas?: RefObject<HTMLDivElement | null>;
  /** Before the zoom, such as undo and redo; null for none. */
  readonly tools: ReactNode;
  /** Opens zoomed out enough to show every step, while they can still be read. */
  readonly opensWhole?: boolean;
  /** On a phone it has no room for the zoom, which would cover a step. */
  readonly isSmallOnPhone?: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const framed = useAppFrame() !== null;
  const own = useRef<HTMLDivElement>(null);
  const canvas = props.canvas ?? own;
  const content = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  /**
   * The place looked at: the step last chosen, or where the person scrolled since, with the cards
   * seen whole there. It alone says where the view goes when the zoom, the window, a panel or the
   * steps change its size: to that place, those cards still whole while there is room for them.
   */
  const looked = useRef<{ x: ViewPlace; y: ViewPlace; whole: ReadonlyArray<Element> }>({
    x: MIDDLE,
    y: TOP,
    whole: [],
  });
  /** The sizes the view last went to `looked` for, and the scroll it then had. */
  const held = useRef({ sizes: "", steps: 0, fits: true, left: 0, top: 0 });
  const sizesOf = (box: HTMLElement, inner: HTMLElement) =>
    [box.clientWidth, box.clientHeight, inner.offsetWidth, inner.offsetHeight, zoom].join(" ");
  const holdPlace = useEffectEvent(() => {
    const box = canvas.current;
    const inner = content.current;
    if (box === null || inner === null) return;
    const steps = widthOf(inner);
    // A pixel of play: both widths are rounded.
    const fits = steps <= box.clientWidth / zoom + 1;
    // Beside steps that fit there is no space, or it would scroll for nothing; beside others, no
    // more than what centres the last card on that side: a narrow view then has it whole.
    const beside = Math.max(
      0,
      Math.min(AROUND, (box.clientWidth - (framed ? FRAMED_CARD : CARD) * zoom) / 2),
    );
    inner.style.paddingInline = fits ? "0" : `${beside / zoom}px`;
    const sizes = sizesOf(box, inner);
    // Not moved again for nothing: a step that just took the focus may have scrolled into view.
    if (sizes === held.current.sizes) return;
    // Steps that fit are looked at whole: others added to them, or taken out, keep the middle.
    if (steps !== held.current.steps && (fits || held.current.fits)) {
      // The graph can be wider on one side: it opens on what starts it, not on its middle.
      const start = framed ? inner.querySelector("[data-step]") : null;
      const [from, to] = start === null ? [0, box.scrollWidth] : spanOf([start], box).x;
      const point = ((from + to) / 2 - box.scrollWidth / 2) / zoom;
      looked.current = { ...looked.current, x: { ...MIDDLE, point }, whole: [] };
    }
    const { x, y } = looked.current;
    const whole = looked.current.whole.filter((card) => card.isConnected);
    let left = box.scrollWidth / 2 + x.point * zoom - x.at * box.clientWidth;
    let top = y.point * zoom - y.at * box.clientHeight;
    if (whole.length > 0) {
      const span = spanOf(whole, box);
      left = showing(left, span.x[0] - EDGE, span.x[1] + EDGE, box.clientWidth);
      top = showing(top, span.y[0] - EDGE, span.y[1] + ABOVE_ZOOM, box.clientHeight);
    }
    // Already there, a scroll going on is not cut short.
    if (Math.abs(left - box.scrollLeft) >= 1 || Math.abs(top - box.scrollTop) >= 1) {
      box.scrollTo({ left, top });
    }
    held.current = { sizes, steps, fits, left: box.scrollLeft, top: box.scrollTop };
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the scroll follows the size of the steps, known once they are drawn
  useLayoutEffect(() => holdPlace());
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the scroll follows the size of the window and of the panels beside it
  useLayoutEffect(() => {
    if (canvas.current === null || content.current === null) return;
    return observeResize([canvas.current, content.current], () => holdPlace());
  }, [canvas]);
  /**
   * Looks at something `start` pixels into the view: at the point as far into it as it is into the
   * view. What was in sight whole stays so in a view of any size with room for it.
   */
  const lookAt = (axis: "x" | "y", start: number, size: number, box: HTMLElement) => {
    const [view, scroll, origin] =
      axis === "x"
        ? [box.clientWidth, box.scrollLeft, box.scrollWidth / 2]
        : [box.clientHeight, box.scrollTop, 0];
    const at = Math.min(1, Math.max(0, start / (view - size || 1)));
    looked.current[axis] = { at, point: (scroll + start + at * size - origin) / zoom };
  };
  const onScroll = (box: HTMLElement) => {
    const inner = content.current;
    // While the size changes, the browser scrolls by itself: nobody moved the view.
    if (inner === null || sizesOf(box, inner) !== held.current.sizes) return;
    const { scrollLeft: left, scrollTop: top } = box;
    if (left === held.current.left && top === held.current.top) return;
    if (left !== held.current.left) lookAt("x", -left, box.scrollWidth, box);
    if (top !== held.current.top) lookAt("y", -top, box.scrollHeight, box);
    held.current = { ...held.current, left, top };
    looked.current.whole = [...inner.querySelectorAll("[data-step]")].filter((card) => {
      const { x, y } = spanOf([card], box);
      return (
        x[0] >= left &&
        x[1] <= left + box.clientWidth &&
        y[0] >= top &&
        y[1] <= top + box.clientHeight
      );
    });
  };
  const onChoose = (target: Element) => {
    const box = canvas.current;
    const step = target.closest("[data-step]");
    if (box === null || step === null) return;
    const view = box.getBoundingClientRect();
    const card = step.getBoundingClientRect();
    lookAt("x", card.left - view.left, card.width, box);
    lookAt("y", card.top - view.top, card.height, box);
    looked.current.whole = [step];
  };
  const fit = (smallest: number) => {
    const box = canvas.current;
    const inner = content.current;
    if (box === null || inner === null) return;
    const scale = Math.min(
      1,
      (box.offsetWidth - 2 * EDGE) / widthOf(inner),
      box.offsetHeight / inner.offsetHeight,
    );
    setZoom(Math.max(smallest, Math.floor(scale * 100) / 100));
  };
  const openWhole = useEffectEvent(() => {
    if (props.opensWhole || framed) fit(READABLE);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the size of the steps is known once they are drawn
  useLayoutEffect(() => openWhole(), []);
  const zoomBy = (by: 1 | -1) => {
    const at = ZOOMS.findIndex((each) => each >= zoom - 0.001);
    const next = ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (at === -1 ? 4 : at) + by))];
    if (next !== undefined) setZoom(next);
  };
  return (
    <div className="relative min-w-0 flex-1">
      <div
        ref={canvas}
        aria-label={gt`The automation's steps`}
        role="region"
        className={cn(
          "absolute inset-0 isolate overflow-auto",
          framed && "cursor-grab select-none [scrollbar-width:none] active:cursor-grabbing",
        )}
        {...(framed ? { onPointerDown: dragView } : {})}
        onScroll={({ currentTarget }) => onScroll(currentTarget)}
        onClickCapture={({ target }) => {
          if (target instanceof Element) onChoose(target);
        }}
        style={{
          backgroundImage: "radial-gradient(var(--color-border) 1px, transparent 1px)",
          backgroundSize: "20px 20px",
        }}
      >
        <div
          ref={content}
          className={cn(
            "flex w-max min-w-full flex-col items-center gap-12",
            framed ? "pt-12 pb-18" : "py-16",
          )}
          style={{ zoom }}
        >
          {props.children}
        </div>
      </div>
      <div
        className={cn(
          "absolute bottom-4 left-4 inline-flex items-center gap-1 rounded-lg border bg-background p-1 shadow-xs/5",
          framed &&
            "bottom-3 left-3 gap-0.5 rounded-nd-panel border-nd-line-selected bg-nd-raised [&_[data-slot=button]]:text-nd-text-muted",
          props.isSmallOnPhone === true && "max-sm:hidden",
        )}
      >
        {props.tools === null ? null : (
          <>
            {props.tools}
            <span aria-hidden className="mx-1 h-4 w-px bg-border" />
          </>
        )}
        <Button variant="ghost" size="icon-sm" aria-label={gt`Zoom out`} onClick={() => zoomBy(-1)}>
          <MinusIcon />
        </Button>
        <span className="w-12 text-center text-sm tabular-nums">{Math.round(zoom * 100)} %</span>
        <Button variant="ghost" size="icon-sm" aria-label={gt`Zoom in`} onClick={() => zoomBy(1)}>
          <PlusIcon />
        </Button>
        <span aria-hidden className="mx-1 h-4 w-px bg-border" />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={gt`Fit it all`}
          onClick={() => fit(ZOOMS[0])}
        >
          <MaximizeIcon />
        </Button>
      </div>
    </div>
  );
}
