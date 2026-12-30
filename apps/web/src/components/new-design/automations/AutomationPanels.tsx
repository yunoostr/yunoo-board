import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Panel, PanelHeader } from "../Panel";
import { RowTab, TabRow } from "../TabRow";

export type SideTab = "proposal" | "step" | "runs";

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
  return (
    // The design's body size, for what the current design writes a size bigger.
    <div className="relative flex min-h-0 min-w-0 flex-1 text-nd-body [--text-base:var(--text-nd-body)] [--text-sm:var(--text-nd-body)] md:gap-(--nd-gap)">
      <Panel className="flex-1 max-md:rounded-none max-md:border-0">
        <AutomationHeader>{props.header}</AutomationHeader>
        {props.children}
      </Panel>
      <Panel
        className={cn(
          "w-66 shrink-0 min-[1241px]:w-76 max-md:absolute max-md:inset-0 max-md:z-20 max-md:w-full max-md:rounded-none max-md:border-0",
          !props.isSideOpen && "max-md:hidden",
        )}
      >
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
