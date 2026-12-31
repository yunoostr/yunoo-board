import { useGT } from "gt-react";
import { type CSSProperties, type ReactNode, useState } from "react";

import { RightPanelResizeHandle } from "~/components/preview/RightPanelResizeHandle";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "~/hooks/useResizableWidth";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { Panel, PanelHeader } from "../Panel";
import { RowTab, TabRow } from "../TabRow";

export type SideTab = "proposal" | "step" | "runs";

const SIDE_MIN = 264;
/** What the steps keep, however wide the panel beside them is made. */
const STEPS_MIN = 440;
/** One press of an arrow on the handle. */
const RESIZE_STEP = 16;

/** The width of the panel beside the steps: the one that was chosen, as far as the window allows. */
function useSideWidth() {
  const isWide = useMediaQuery("(min-width: 1440px)");
  const [room, setRoom] = useState(Number.POSITIVE_INFINITY);
  // A window too narrow for both keeps the panel usable: the steps scroll.
  const maxWidth = Math.max(SIDE_MIN, room - STEPS_MIN);
  const { handlers, setWidth, width } = useResizableWidth({
    storageKey: "yunoo.automationSideWidth",
    defaultWidth: isWide ? 400 : 304,
    minWidth: SIDE_MIN,
    maxWidth,
    edge: "left",
  });
  return { handlers, setWidth, width, maxWidth, setRoom };
}

/**
 * An automation in the new design: its steps in one panel, and beside them the step chosen, the
 * runs, or what a bot proposes. A narrow window shows the second over the first, while something
 * is open in it.
 */
export function AutomationPanels(props: {
  readonly header: ReactNode;
  readonly children: ReactNode;
  readonly side: ReactNode;
  readonly tab: SideTab;
  readonly tabs: ReadonlyArray<SideTab>;
  readonly onTab: (tab: SideTab) => void;
  /** Something is open beside the steps. */
  readonly isSideOpen: boolean;
}) {
  const gt = useGT();
  const names: Readonly<Record<SideTab, string>> = {
    proposal: gt`Proposal`,
    step: gt({ context: "tab with the settings of the chosen step" })`Step`,
    runs: gt({ context: "tab with each time an automation ran" })`Runs`,
  };
  const isBeside = useMediaQuery("md");
  const { handlers, maxWidth, setRoom, setWidth, width } = useSideWidth();
  return (
    // The design's body size, for what the current design writes a size bigger.
    <div
      ref={(row) => {
        if (row === null) return;
        const measure = () => setRoom(row.clientWidth);
        measure();
        return observeResize(row, measure);
      }}
      className="relative flex min-h-0 min-w-0 flex-1 text-nd-body [--text-base:var(--text-nd-body)] [--text-sm:var(--text-nd-body)] md:gap-(--nd-gap)"
    >
      <Panel className="flex-1 max-md:rounded-none max-md:border-0">
        <AutomationHeader>{props.header}</AutomationHeader>
        {props.children}
      </Panel>
      <Panel
        className={cn(
          "relative w-(--resizable-width) shrink-0 max-md:absolute max-md:inset-0 max-md:z-20 max-md:w-full max-md:rounded-none max-md:border-0",
          !props.isSideOpen && "max-md:hidden",
        )}
        style={{ [RESIZABLE_WIDTH_PROPERTY]: `${width}px` } as CSSProperties}
      >
        {isBeside ? (
          <RightPanelResizeHandle
            handlers={handlers}
            label={gt`Width of the panel`}
            tabIndex={0}
            aria-valuenow={width}
            aria-valuemin={SIDE_MIN}
            aria-valuemax={maxWidth}
            onKeyDown={(event) => {
              if (event.altKey || event.ctrlKey || event.metaKey) return;
              const next = {
                ArrowLeft: width + RESIZE_STEP,
                ArrowRight: width - RESIZE_STEP,
                Home: SIDE_MIN,
                End: maxWidth,
              }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              event.stopPropagation();
              setWidth(next);
            }}
          />
        ) : null}
        <PanelHeader className="max-md:hidden">
          <TabRow value={props.tab} onValueChange={props.onTab} label={gt`Beside the steps`}>
            {props.tabs.map((tab) => (
              <RowTab key={tab} value={tab}>
                {names[tab]}
              </RowTab>
            ))}
          </TabRow>
        </PanelHeader>
        {/* The panels of the current design, without their own frame nor the way to close them. */}
        <div className="flex min-h-0 flex-1 flex-col md:[&>aside>header>button:last-child]:hidden [&>aside]:min-h-0 [&>aside]:w-full [&>aside]:flex-1 [&>aside]:border-l-0 [&>aside>div]:px-4 [&>aside>footer]:px-4 [&>aside>header]:border-b-0 [&>aside>header]:px-4">
          {props.side}
        </div>
      </Panel>
    </div>
  );
}

/** The row on top of the steps: the automation's name, then what acts on it. */
export function AutomationHeader(props: { readonly children: ReactNode }) {
  return <PanelHeader className="gap-2 pr-3 pl-3.5">{props.children}</PanelHeader>;
}

/** Beside the steps while none is chosen. */
export function NoStepChosen() {
  const gt = useGT();
  return <p className="px-4 py-6 text-nd-text-muted">{gt`Choose a step to see what it does.`}</p>;
}
