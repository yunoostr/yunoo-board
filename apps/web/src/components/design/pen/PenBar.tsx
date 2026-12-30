import { T, useGT } from "gt-react";
import { PlusIcon, SplineIcon, Trash2Icon, TriangleIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Separator } from "~/components/ui/separator";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import type { DesignPen } from "./usePen";

/** What the pen can do, over the tools. */
export function PenBar({ pen, onUsed }: { readonly pen: DesignPen; readonly onUsed: () => void }) {
  const gt = useGT();
  const { chosen, isDrawing } = pen;
  const act = (run: () => void) => () => {
    run();
    onUsed();
  };
  return (
    <div
      role="toolbar"
      aria-label={gt({ context: "design tool, draws curves" })`Pen`}
      className="popup-surface pointer-events-auto flex max-w-full items-center gap-1 rounded-xl p-1 text-xs"
    >
      {isDrawing ? (
        <span className="px-2">
          <T>Click for a corner, drag for a curve</T>
        </span>
      ) : (
        <>
          <ToggleGroup
            aria-label={gt`Kind of point`}
            disabled={chosen === null}
            value={chosen === null ? [] : [chosen.kind === "corner" ? "corner" : "curve"]}
            onValueChange={([next]) => {
              if (next === undefined || chosen === null) return;
              pen.setKind(next === "corner" ? "corner" : chosen.isEnd ? "free" : "equal");
              onUsed();
            }}
          >
            <Toggle value="curve">
              <SplineIcon />
              <T context="a point that a curve goes through">Curve</T>
            </Toggle>
            <Toggle value="corner">
              <TriangleIcon />
              <T context="a point where the line turns sharply">Corner</T>
            </Toggle>
          </ToggleGroup>
          <Separator orientation="vertical" className="mx-1 h-5" />
          <BarButton
            label={gt`Add a point after this one`}
            onClick={act(pen.addPoint)}
            chosen={chosen}
          >
            <PlusIcon />
          </BarButton>
          <BarButton label={gt`Delete the point`} onClick={act(pen.removePoint)} chosen={chosen}>
            <Trash2Icon />
          </BarButton>
        </>
      )}
      <Separator orientation="vertical" className="mx-1 h-5" />
      <Button size="sm" variant="ghost" onClick={act(pen.leave)}>
        <T context="ends the drawing of a path">Done</T>
      </Button>
    </div>
  );
}

function BarButton({
  label,
  chosen,
  onClick,
  children,
}: {
  readonly label: string;
  readonly chosen: DesignPen["chosen"];
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          disabled={chosen === null}
          onClick={onClick}
        />
      }
    >
      {children}
    </SharedTooltipTrigger>
  );
}
