import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";

import { cn } from "~/lib/utils";

/** A few choices side by side, one at a time. `label` names them for screen readers. */
export function Segments<Value extends string>(props: {
  readonly label: string;
  readonly value: Value;
  readonly options: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly onChange: (value: Value) => void;
  readonly className?: string;
}) {
  return (
    <ToggleGroup
      aria-label={props.label}
      value={[props.value]}
      onValueChange={(next) => {
        const chosen = props.options.find((option) => option.value === next[0]);
        if (chosen !== undefined) props.onChange(chosen.value);
      }}
      className={cn(
        "flex w-fit max-w-full flex-wrap gap-0.5 rounded-nd-row border border-nd-line p-0.5",
        props.className,
      )}
      data-slot="nd-segments"
    >
      {props.options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          className="h-6 cursor-pointer rounded-md border border-transparent px-2 text-nd-control whitespace-nowrap text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-pressed:border-nd-line-selected data-pressed:bg-nd-selected-in-panel data-pressed:text-nd-text"
        >
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
