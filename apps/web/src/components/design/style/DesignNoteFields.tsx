import type { DesignProps } from "@yunoo/contracts";
import { DESIGN_NOTE_COLORS } from "@yunoo/shared/designNotes";
import { useGT } from "gt-react";
import { SplineIcon, MinusIcon } from "lucide-react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import { DesignSection, type DesignSectionProps } from "./DesignStyleParts";

type Fields = Pick<DesignSectionProps, "disabled" | "onSet"> & { readonly props: DesignProps };

/** The color of a note's sheet. One that a bot mixed itself comes last. */
export function DesignNoteFields({ props, disabled, onSet }: Fields) {
  const gt = useGT();
  const named: ReadonlyArray<readonly [color: string, name: string]> = [
    [DESIGN_NOTE_COLORS.yellow, gt({ context: "the color of a note" })`Yellow`],
    [DESIGN_NOTE_COLORS.pink, gt({ context: "the color of a note" })`Pink`],
    [DESIGN_NOTE_COLORS.blue, gt({ context: "the color of a note" })`Blue`],
    [DESIGN_NOTE_COLORS.green, gt({ context: "the color of a note" })`Green`],
    [DESIGN_NOTE_COLORS.orange, gt({ context: "the color of a note" })`Orange`],
    [DESIGN_NOTE_COLORS.violet, gt({ context: "the color of a note" })`Purple`],
  ];
  const own = String(props.note).toLowerCase();
  const isNamed = named.some(([color]) => color === own);
  const title = gt`Color of the note`;
  return (
    <DesignSection title={title} isEmpty={false}>
      <ToggleGroup
        aria-label={title}
        className="w-full"
        disabled={disabled}
        value={[own]}
        onValueChange={([next]) => {
          if (next !== undefined) onSet({ note: next });
        }}
      >
        {[...named, ...(isNamed ? [] : [[own, own] as const])].map(([color, name]) => (
          <SharedTooltipTrigger
            key={color}
            label={name}
            render={<Toggle value={color} aria-label={name} className="min-w-0 flex-1" />}
          >
            <span
              aria-hidden
              className="size-4 rounded-sm border border-black/15"
              style={{ background: color }}
            />
          </SharedTooltipTrigger>
        ))}
      </ToggleGroup>
    </DesignSection>
  );
}

/** Whether a line goes straight from one end to the other, or bends. */
export function DesignLineFields({ props, disabled, onSet }: Fields) {
  const gt = useGT();
  const title = gt`Shape of the line`;
  return (
    <DesignSection title={title} isEmpty={false}>
      <ToggleGroup
        aria-label={title}
        className="w-full *:flex-1"
        disabled={disabled}
        value={[props.curved === true ? "curved" : "straight"]}
        onValueChange={([next]) => {
          if (next !== undefined) onSet({ curved: next === "curved" ? true : null });
        }}
      >
        <Toggle value="straight">
          <MinusIcon />
          {gt({ context: "a line that does not bend" })`Straight`}
        </Toggle>
        <Toggle value="curved">
          <SplineIcon />
          {gt({ context: "a line that bends" })`Curved`}
        </Toggle>
      </ToggleGroup>
    </DesignSection>
  );
}
