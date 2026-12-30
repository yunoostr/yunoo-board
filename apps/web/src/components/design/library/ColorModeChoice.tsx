import type { DesignColorMode } from "@yunoo/shared/designLibrary";
import { useGT } from "gt-react";
import { MoonIcon, SunIcon } from "lucide-react";

import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

/** Light or dark: which value of the saved colors is seen, or set. */
export function ColorModeChoice({
  label,
  mode,
  disabled = false,
  onChoose,
}: {
  readonly label: string;
  readonly mode: DesignColorMode;
  readonly disabled?: boolean;
  readonly onChoose: (mode: DesignColorMode) => void;
}) {
  const gt = useGT();
  return (
    <ToggleGroup<DesignColorMode>
      aria-label={label}
      className="w-full *:flex-1"
      disabled={disabled}
      value={[mode]}
      onValueChange={([next]) => {
        if (next !== undefined && next !== mode) onChoose(next);
      }}
    >
      <Toggle value="light">
        <SunIcon />
        {gt({ context: "saved colors of a design, as they are in the light" })`Light`}
      </Toggle>
      <Toggle value="dark">
        <MoonIcon />
        {gt({ context: "saved colors of a design, as they are in the dark" })`Dark`}
      </Toggle>
    </ToggleGroup>
  );
}
