import { T, useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { Separator } from "~/components/ui/separator";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import { DesignNumberField, readSize } from "../DesignFields";

export const PENCIL_WIDTH = 4;
const WIDTHS = [2, PENCIL_WIDTH, 8, 16];

const readWidth = (text: string) => {
  const width = readSize(text);
  return width === 0 ? null : width;
};

/** How thick the pencil draws, over the tools. */
export function PencilBar({
  width,
  onWidth,
  onLeave,
  onUsed,
}: {
  readonly width: number;
  readonly onWidth: (width: number) => void;
  readonly onLeave: () => void;
  /** A button was used: the keys go back to the drawing. */
  readonly onUsed: () => void;
}) {
  const gt = useGT();
  return (
    <div
      role="toolbar"
      aria-label={gt({ context: "design tool, draws by hand" })`Pencil`}
      className="popup-surface pointer-events-auto flex max-w-full items-center gap-1 rounded-xl p-1 text-xs"
    >
      <ToggleGroup
        aria-label={gt`Thickness of the line`}
        value={[String(width)]}
        onValueChange={([next]) => {
          if (next !== undefined) onWidth(Number(next));
          onUsed();
        }}
      >
        {WIDTHS.map((each) => (
          <Toggle
            key={each}
            value={String(each)}
            aria-label={gt`Thickness ${{ width: each }}`}
            className="w-8"
          >
            <span
              aria-hidden
              className="shrink-0 rounded-full bg-current"
              style={{ width: each, height: each }}
            />
          </Toggle>
        ))}
      </ToggleGroup>
      <div className="w-16">
        <DesignNumberField
          label={gt`Thickness of the line`}
          value={width}
          read={readWidth}
          disabled={false}
          onCommit={onWidth}
        />
      </div>
      <Separator orientation="vertical" className="mx-1 h-5" />
      <Button size="sm" variant="ghost" onClick={onLeave}>
        <T context="ends the drawing of a path">Done</T>
      </Button>
    </div>
  );
}
