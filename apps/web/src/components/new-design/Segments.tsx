import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

export interface Segment<Value extends string> {
  readonly value: Value;
  readonly label: ReactNode;
  readonly icon?: ReactNode;
  readonly title?: string | undefined;
}

/** A few choices side by side, one of them on. `bare` drops the frame, for the top row. */
export function Segments<Value extends string>({
  label,
  value,
  options,
  onValueChange,
  bare = false,
}: {
  /** Names the choice for screen readers. */
  readonly label: string;
  readonly value: Value;
  readonly options: readonly Segment<Value>[];
  readonly onValueChange: (value: Value) => void;
  readonly bare?: boolean;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      className={cn("flex shrink-0 gap-0.5", !bare && "rounded-nd-row border border-nd-line p-0.5")}
      data-slot="nd-segments"
      value={[value]}
      onValueChange={(next: Value[]) => {
        // Pressing the choice that is on keeps it on.
        const [chosen] = next;
        if (chosen !== undefined) onValueChange(chosen);
      }}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          title={option.title}
          className={cn(
            "flex cursor-pointer items-center gap-1.5 whitespace-nowrap border border-transparent px-2.25 text-nd-control text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-pressed:border-nd-line-selected data-pressed:text-nd-text [&_svg]:size-3.5 [&_svg]:shrink-0",
            bare
              ? "h-(--nd-control-height) rounded-nd-control data-pressed:bg-nd-selected"
              : "h-6 rounded-md data-pressed:bg-nd-selected-in-panel",
          )}
        >
          {option.icon}
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
