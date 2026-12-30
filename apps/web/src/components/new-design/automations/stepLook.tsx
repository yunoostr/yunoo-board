import type { AutomationStep } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";
import { StillBotAvatar } from "../../bots/BotAvatar";
import { AnyBot, botNameOf, botOf, type StepBots } from "../../automations/AutomationBotStep";
import type { StepText } from "../../automations/automationStepText";

/** What shows over a step's title: who does it, or what kind of step it is. Null is the start. */
export function useKindText() {
  const gt = useGT();
  return (step: AutomationStep | null, bots: StepBots, text: StepText): string => {
    switch (step?.type) {
      case undefined:
        return gt({ context: "over what starts an automation, as “Every Monday”" })`When`;
      case "bot":
        return botNameOf(bots, step) ?? gt`A bot`;
      case "prompt":
        return botNameOf(bots, step) ?? gt`A prompt`;
      case "condition":
        return gt({ context: "over the rule that splits an automation in two paths" })`If`;
      case "wait":
        return gt`Wait`;
      case "approval":
        return gt`Your approval`;
      case "notify":
        return gt`Inbox`;
      case "workflow":
        return gt`Code`;
      default:
        return text.line;
    }
  };
}

/** What a step is about, in the words of its owner when they named it. */
export function stepTitle(step: AutomationStep | null, text: StepText): string {
  if (step === null || step.title.trim() !== "") return text.name;
  switch (step.type) {
    case "bot":
      return text.brief?.trim() || text.line || text.name;
    case "condition":
    case "approval":
    case "notify":
    case "workflow":
      return text.line || text.name;
    default:
      return text.name;
  }
}

/** The face of the bot that does a step, or the step's icon in a tile. */
export function StepMark(props: {
  readonly step: AutomationStep | null;
  readonly bots: StepBots;
  readonly text: StepText;
  readonly size: 32 | 36;
}) {
  const { bots, size, step, text } = props;
  const bot = step?.type === "bot" || step?.type === "prompt" ? botOf(bots, step) : undefined;
  if (bot !== undefined) {
    return <StillBotAvatar environmentId={bots.environmentId} bot={bot} size={size} />;
  }
  if (step?.type === "bot") return <AnyBot size={size} />;
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={cn(
        "grid shrink-0 place-items-center rounded-nd-item border border-nd-line bg-nd-panel [&_svg]:size-4",
        text.logo ? "text-nd-text" : "text-nd-text-muted",
      )}
    >
      <text.Icon />
    </span>
  );
}
