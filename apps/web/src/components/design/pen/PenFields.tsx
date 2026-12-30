import { T, useGT } from "gt-react";
import { PenToolIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import { DesignNumberField } from "../DesignFields";
import { DesignSection } from "../style/DesignStyleParts";
import type { PenKind } from "./penPath";
import type { DesignPen } from "./usePen";

/** The points of the selected path: a way to them, then the chosen one. */
export function PenFields({
  pen,
  disabled,
  onEnter,
}: {
  readonly pen: DesignPen;
  readonly disabled: boolean;
  readonly onEnter: () => void;
}) {
  const gt = useGT();
  const { state, chosen, isClosed } = pen;
  if (state?.type === "draw") return null;
  if (state?.type !== "edit") {
    return (
      <Button size="sm" variant="outline" disabled={disabled} onClick={onEnter}>
        <PenToolIcon />
        <T>Edit the points</T>
      </Button>
    );
  }
  const kinds: ReadonlyArray<readonly [PenKind, string]> = [
    ["corner", gt({ context: "a point where the line turns sharply" })`Corner`],
    ["free", gt({ context: "a point whose two handles move apart" })`Free`],
    ["equal", gt({ context: "a point whose two handles mirror each other" })`Equal`],
  ];
  return (
    <>
      {chosen === null ? null : (
        <DesignSection title={gt({ context: "one point of a path" })`Point`} isEmpty={false}>
          <div className="grid grid-cols-2 gap-2">
            {(["x", "y"] as const).map((axis) => (
              <DesignNumberField
                key={axis}
                label={
                  axis === "x"
                    ? gt`Horizontal position of the point`
                    : gt`Vertical position of the point`
                }
                sign={axis.toUpperCase()}
                value={chosen.place[axis]}
                disabled={disabled}
                onCommit={(value) => pen.setPlace({ ...chosen.place, [axis]: value })}
              />
            ))}
          </div>
          <ToggleGroup
            aria-label={gt`Handles of the point`}
            className="w-full"
            disabled={disabled}
            value={[chosen.kind]}
            onValueChange={([next]) => {
              if (next !== undefined) pen.setKind(next);
            }}
          >
            {kinds.map(([kind, label]) => (
              <Toggle
                key={kind}
                value={kind}
                disabled={kind === "equal" && chosen.isEnd}
                className="min-w-0 flex-1"
              >
                {label}
              </Toggle>
            ))}
          </ToggleGroup>
        </DesignSection>
      )}
      <DesignSection title={gt({ context: "a free shape made of curves" })`Path`} isEmpty={false}>
        <ToggleGroup
          aria-label={gt`Ends of the path`}
          className="w-full"
          disabled={disabled}
          value={isClosed === null ? [] : [isClosed ? "closed" : "open"]}
          onValueChange={([next]) => {
            if (next !== undefined) pen.setClosed(next === "closed");
          }}
        >
          <Toggle value="open" className="min-w-0 flex-1">
            <T context="a path whose ends do not meet">Open</T>
          </Toggle>
          <Toggle value="closed" className="min-w-0 flex-1">
            <T context="a path whose ends meet">Closed</T>
          </Toggle>
        </ToggleGroup>
      </DesignSection>
    </>
  );
}
