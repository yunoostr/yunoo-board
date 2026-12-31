import type { AutomationStep } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { CheckIcon, Minimize2Icon } from "lucide-react";

import type { StepBots } from "../../automations/AutomationBotStep";
import type { StepText } from "../../automations/automationStepText";
import { Button } from "../../ui/button";
import { StepMark, stepTitle, useKindText } from "./stepLook";

/** Where the brief of a step is written large, in place of the steps: whose it is, then the text. */
export function LargeBriefView(props: {
  readonly step: AutomationStep;
  readonly bots: StepBots;
  readonly text: StepText;
  /** Whether what was typed is on its server; null while something else says it, or nothing is. */
  readonly saving: "underWay" | "done" | null;
  /** The brief's own field comes in it. */
  readonly onPlace: (place: HTMLElement | null) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const kindText = useKindText();
  const { bots, onClose, onPlace, saving, step, text } = props;
  return (
    <section aria-label={gt`The brief, with more room`} className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-13 shrink-0 items-center gap-2.5 border-b border-nd-line pr-2 pl-3.5">
        <StepMark step={step} bots={bots} text={text} size={32} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-nd-text-muted">{kindText(step, bots, text)}</p>
          <p className="truncate font-semibold">{stepTitle(step, text)}</p>
        </div>
        {saving === null ? null : (
          <span role="status" className="flex items-center gap-1.5 text-xs text-nd-text-muted">
            {saving === "underWay" ? (
              gt`Saving…`
            ) : (
              <>
                <CheckIcon aria-hidden className="size-3.5" />
                {gt({ context: "what was typed is on the server" })`Saved`}
              </>
            )}
          </span>
        )}
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={gt({ context: "verb, puts a large text back in its column" })`Reduce`}
          onClick={onClose}
        >
          <Minimize2Icon />
        </Button>
      </div>
      <div ref={onPlace} className="min-h-0 flex-1 overflow-y-auto px-8 pt-7 pb-24" />
    </section>
  );
}
