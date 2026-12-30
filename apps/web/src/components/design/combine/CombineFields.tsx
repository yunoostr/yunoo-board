import type { DesignElements } from "@yunoo/client-runtime/state/design";
import type { DesignCombineOperation, DesignOperation } from "@yunoo/contracts";
import { type DesignCombined, combineOperationOf } from "@yunoo/shared/designCombine";
import { writeDesignPath } from "@yunoo/shared/designPath";
import { T, useGT } from "gt-react";
import { useId } from "react";

import { Button } from "~/components/ui/button";
import { cn, randomUUID } from "~/lib/utils";

import { updateOf } from "../designChanges";
import { shapePaints } from "../designPaint";
import type { DesignNode, DesignTree } from "../designTree";
import { grown } from "../designView";
import { DesignSection } from "../style/DesignStyleParts";
import {
  canCombine,
  combine,
  COMBINE_OPERATIONS,
  combinedEachWay,
  flatten,
  flattenProblem,
  previewed,
} from "./combineShapes";

/** Four ways to make one shape of several, each as it would come out, and a way out of it. */
export function CombineFields({
  tree,
  saved,
  ids,
  selected,
  revision,
  disabled,
  onChange,
  onSelect,
}: {
  readonly tree: DesignTree;
  /** The elements of the file, with the copies of components as it has them. */
  readonly saved: DesignElements;
  readonly ids: ReadonlyArray<string>;
  /** The selected element, when there is only one. */
  readonly selected: DesignNode | null;
  readonly revision: number;
  readonly disabled: boolean;
  /** Returns whether it was sent. */
  readonly onChange: (operations: ReadonlyArray<DesignOperation>) => boolean;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const hint = useId();
  const combination = selected?.combined === undefined ? null : selected;
  const shown = combination ?? (canCombine(tree, ids) ? previewed(tree, ids) : null);
  if (shown === null) return null;
  const ways = combinedEachWay(shown);
  const hasFailed = ways.every((way) => way.hasFailed);
  const current = combination === null ? null : combineOperationOf(combination.element.props);
  const names: Readonly<Record<DesignCombineOperation, string>> = {
    unite: gt({ context: "makes one shape of several" })`Unite`,
    subtract: gt({ context: "cuts shapes out of the one behind them" })`Subtract`,
    intersect: gt({ context: "keeps what all the shapes cover" })`Intersect`,
    exclude: gt({ context: "takes away what two shapes both cover" })`Exclude`,
  };
  const choose = (operation: DesignCombineOperation) => {
    if (combination !== null) {
      if (operation !== current) onChange([updateOf(combination.element, { operation })]);
      return;
    }
    const id = randomUUID();
    if (onChange(combine(tree, ids, { id, operation }, revision))) onSelect(id);
  };
  const problem = combination === null ? null : flattenProblem(combination);
  const notes = {
    failed: gt`These shapes are too complex to combine. They are shown one over the other, and none is lost.`,
    empty: gt`Nothing is left of these shapes this way. They are still in the layers.`,
    large: gt`The result has too many points to become one path.`,
  };
  return (
    <DesignSection title={gt({ context: "makes one shape of several" })`Combine`} isEmpty={false}>
      <div
        role="group"
        aria-label={gt`How the shapes combine`}
        className="grid grid-cols-4 gap-1.5"
      >
        {COMBINE_OPERATIONS.map((operation, index) => (
          <button
            key={operation}
            type="button"
            aria-pressed={combination === null ? undefined : operation === current}
            disabled={disabled || (combination === null && hasFailed)}
            onClick={() => choose(operation)}
            className="group/way flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-64"
          >
            <span
              className={cn(
                "flex aspect-square w-full items-center justify-center rounded-lg border border-border bg-white p-1.5",
                operation === current
                  ? "border-primary ring-1 ring-primary"
                  : "group-enabled/way:group-hover/way:border-foreground/32",
              )}
            >
              <WayPreview way={ways[index]!} node={shown} />
            </span>
            <span className="max-w-full truncate text-2xs">{names[operation]}</span>
          </button>
        ))}
      </div>
      {combination === null ? (
        hasFailed ? (
          <p role="status" className="text-muted-foreground text-xs">
            <T>These shapes are too complex to combine.</T>
          </p>
        ) : null
      ) : (
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || problem !== null}
            aria-describedby={problem === null ? undefined : hint}
            onClick={() => {
              const id = randomUUID();
              if (onChange(flatten(tree, saved, combination, id, revision))) onSelect(id);
            }}
          >
            <T>Flatten into one path</T>
          </Button>
          {problem === null ? null : (
            <p id={hint} role="status" className="text-muted-foreground text-xs">
              {notes[problem]}
            </p>
          )}
        </>
      )}
    </DesignSection>
  );
}

/** On white, in the color of the shape. The four are drawn at one scale, so they can be compared. */
function WayPreview({ way, node }: { readonly way: DesignCombined; readonly node: DesignNode }) {
  const { path, around, hasFailed } = way;
  if (around === null || hasFailed) return null;
  const size = Math.max(around.width, around.height);
  const room = grown(around, size / 20, size / 20);
  const flat = shapePaints(node.element.props.fills, around).find((paint) => "color" in paint);
  const fill = flat !== undefined && "color" in flat ? flat.color : "#808080";
  return (
    <svg
      aria-hidden
      viewBox={`${room.x} ${room.y} ${room.width} ${room.height}`}
      className="size-full"
    >
      <path d={writeDesignPath(path)} fillRule="evenodd" fill={fill} />
    </svg>
  );
}
