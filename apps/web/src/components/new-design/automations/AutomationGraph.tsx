import type { AutomationTryStep } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { ShieldOffIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import {
  AddStep,
  CardMarks,
  type CanvasProps,
  NodeView as StepsView,
  type RanCard,
} from "../../automations/AutomationCanvas";
import type { CanvasNode, Place } from "../../automations/automationCanvas.logic";
import type { RanState } from "../../automations/automationRun.logic";
import { ThreadDot } from "../../ThreadDot";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { useAppFrame } from "../appFrameSlots";
import { StepMark, stepTitle, useKindText } from "./stepLook";
import { CARD_HEIGHT, CARD_WIDTH, layoutSteps } from "./stepsLayout";

type StepsProps = CanvasProps & { readonly node: CanvasNode };

/** The steps of an automation: as a graph in the new design, as they are today outside it. */
export function NodeView(props: StepsProps) {
  return useAppFrame() === null ? <StepsView {...props} /> : <AutomationGraph {...props} />;
}

/** The colour of a link a run took; one it did not take keeps the colour of the others. */
const LINK_COLOR: Readonly<Record<RanState, string>> = {
  none: "",
  cut: "text-thread-dot-done",
  running: "text-thread-dot-done",
  waiting: "text-thread-dot-done",
  done: "text-thread-dot-done",
  failed: "text-thread-dot-failed",
};
const isTaken = (state: RanState | undefined) => state !== undefined && state !== "none";

const CARD_BORDER: Readonly<Record<RanState, string>> = {
  none: "",
  cut: "",
  running: "",
  waiting: "border-thread-dot-input/60",
  done: "",
  failed: "border-thread-dot-failed/60",
};

/** What a try did there, when it says more than that it went through. */
const triedLine = (tried: { readonly step: AutomationTryStep | null; line: string | null }) =>
  tried.step === null ? null : tried.line;
/** Said in place of its kind while it calls for its owner; the panel has the rest. */
const ranLine = ({ line, state }: RanCard) =>
  state === "failed" || state === "waiting" || state === "running" ? line : null;

const isOver = (state: RanState): state is "done" | "failed" =>
  state === "done" || state === "failed";

function GraphCard(props: StepsProps) {
  const gt = useGT();
  const kindText = useKindText();
  const { bots, node } = props;
  const text = props.textOf(node);
  const mark = props.marks?.get(node.id);
  const ran = props.ran?.card(node);
  const tried = props.tried?.(node);
  const run = props.tried === undefined && ran === undefined ? props.runOf(node.id) : null;
  const isSelected = props.selected === node.id;
  const isFar = ran?.state === "none" || tried?.step === null;
  const card = {
    id: node.id,
    text,
    selected: isSelected,
    problem: props.problems.has(node.id),
    ...(tried === undefined ? {} : { tried }),
    ...(ran === undefined || isOver(ran.state) ? {} : { ran }),
    onSelect: () => props.onSelect(node.id),
  };
  const kind = kindText(node.step, bots, text);
  const over =
    (ran === undefined ? null : ranLine(ran)) ?? (tried === undefined ? null : triedLine(tried));
  return (
    <SharedTooltipTrigger
      label={text.line === "" ? null : text.line}
      render={
        <button
          type="button"
          data-step={node.id}
          aria-pressed={isSelected}
          onClick={card.onSelect}
          className={cn(
            "flex size-full items-center gap-3 rounded-nd-panel border border-nd-line-input bg-nd-raised pr-3.5 pl-3 text-start outline-none hover:border-nd-line-selected focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            ran !== undefined && CARD_BORDER[ran.state],
            run?.status === "waiting" && CARD_BORDER.waiting,
            mark?.kind === "added" && "border-dashed border-nd-added",
            mark?.kind === "changed" && "border-info/60",
            isSelected && "border-nd-text-muted bg-nd-selected-in-panel hover:border-nd-text-muted",
            isFar && "bg-nd-panel *:opacity-40",
          )}
        />
      }
    >
      <StepMark step={node.step} bots={bots} text={text} size={32} />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "flex items-center gap-1 text-xs text-nd-text-muted",
            ran?.state === "failed" && "text-destructive-foreground",
            (ran?.state === "waiting" || run?.status === "waiting") && "text-warning-foreground",
          )}
        >
          <span className="truncate">{over ?? kind}</span>
          {text.access === undefined ? null : (
            <span className="flex shrink-0 items-center gap-1">
              <ShieldOffIcon aria-hidden className="size-3" />
              {text.access}
            </span>
          )}
        </span>
        <span className="block truncate leading-4.5 font-medium">{stepTitle(node.step, text)}</span>
      </span>
      {ran === undefined || !isOver(ran.state) ? null : (
        <ThreadDot
          state={{ dot: ran.state, detail: null, connection: null }}
          label={ran.state === "done" ? gt`Done` : gt`It stopped here`}
        />
      )}
      <CardMarks {...card} />
    </SharedTooltipTrigger>
  );
}

const keyOf = ({ branch, from }: Place) => `${from} ${branch ?? ""}`;

/** A step and everything under it, each at its place, with the links drawn behind them. */
function AutomationGraph(props: StepsProps) {
  const gt = useGT();
  const isReadOnly = props.readOnly === true;
  // On the page of a run nothing is added.
  const layout = layoutSteps(props.node, isReadOnly || props.ran !== undefined);
  const links = layout.links
    .map((link) => ({ ...link, ran: props.ran?.link(link.place) }))
    // The ones a run took go over the others where two paths part.
    .sort((left, right) => Number(isTaken(left.ran)) - Number(isTaken(right.ran)));
  return (
    <div
      className="relative shrink-0 text-nd-body text-nd-text"
      style={{ width: layout.width, height: layout.height }}
    >
      <svg
        aria-hidden
        width={layout.width}
        height={layout.height}
        fill="none"
        className="pointer-events-none absolute inset-0 overflow-visible"
      >
        {links.map(({ joints, path, place, ran, to }) => {
          const isAdded = to !== undefined && props.marks?.get(to)?.kind === "added";
          return (
            <g
              key={keyOf(place)}
              data-link={ran}
              className={cn(
                "text-nd-line-selected",
                ran !== undefined && LINK_COLOR[ran],
                isAdded && "text-nd-added",
              )}
            >
              <path
                d={path}
                stroke="currentColor"
                strokeWidth={isTaken(ran) ? 2 : 1.5}
                strokeDasharray={isAdded || to === undefined ? "3 4" : undefined}
              />
              {joints.map(({ x, y }) => (
                <circle
                  key={y}
                  cx={x}
                  cy={y}
                  r="3"
                  strokeWidth="1.3"
                  className={cn(
                    "fill-nd-panel",
                    isTaken(ran) ? "stroke-current" : "stroke-nd-text-faint",
                  )}
                />
              ))}
            </g>
          );
        })}
      </svg>
      {layout.words.map(({ place, x, y }) => (
        <span
          key={keyOf(place)}
          style={{ left: x, top: y }}
          className="absolute -translate-1/2 rounded-nd-control border border-nd-line-selected bg-nd-panel px-2 py-px text-xs leading-4.5 text-nd-text-muted"
        >
          {place.branch === "yes" ? gt`Yes` : gt`No`}
        </span>
      ))}
      {layout.cards.map(({ node, x, y }) => {
        const mark = props.marks?.get(node.id);
        return (
          <div
            key={node.id}
            className="absolute"
            style={{ left: x - CARD_WIDTH / 2, top: y, width: CARD_WIDTH, height: CARD_HEIGHT }}
          >
            {mark === undefined ? null : (
              <span
                className={cn(
                  "absolute start-1 end-[calc(50%+8px)] bottom-full mb-1 truncate text-xs",
                  mark.kind === "added" ? "text-nd-added" : "text-info-foreground",
                )}
              >
                {mark.label}
              </span>
            )}
            <GraphCard {...props} node={node} />
          </div>
        );
      })}
      {layout.joins.map(({ place, step, x, y }) => (
        <SharedTooltipTrigger
          key={keyOf(place)}
          render={<span style={{ left: x, top: y, maxWidth: CARD_WIDTH }} />}
          label={props.nameOf(step)}
          className={cn(
            "absolute -translate-1/2 truncate rounded-nd-control border border-dashed border-nd-line-selected bg-nd-panel px-2 text-xs leading-5.5 text-nd-text-muted",
            props.ran?.link(place) === "none" && "text-nd-text-faint",
          )}
        >
          {gt`Goes on with “${{ name: props.nameOf(step) }}”`}
        </SharedTooltipTrigger>
      ))}
      {layout.adds.map(({ isEnd, place, x, y }) => (
        <span
          key={keyOf(place)}
          style={{ left: x, top: y }}
          className="group/link absolute grid size-9 -translate-1/2 place-items-center"
        >
          <AddStep
            place={place}
            label={props.afterName(place)}
            choices={props.choices}
            onAdd={props.onAdd}
            onLink={!isEnd}
            isSmall
          />
        </span>
      ))}
    </div>
  );
}
