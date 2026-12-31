import { T, useGT } from "gt-react";
import {
  AlignCenterHorizontalIcon,
  AlignCenterVerticalIcon,
  AlignEndHorizontalIcon,
  AlignEndVerticalIcon,
  AlignHorizontalDistributeCenterIcon,
  AlignHorizontalSpaceAroundIcon,
  AlignStartHorizontalIcon,
  AlignStartVerticalIcon,
  AlignVerticalDistributeCenterIcon,
  AlignVerticalSpaceAroundIcon,
  type IconComponent,
  RotateCwIcon,
} from "~/icons";
import type { DesignOperation } from "@yunoo/contracts";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import {
  align,
  canAlign,
  cornerAround,
  type DesignEdge,
  gapBetween,
  holdsLocked,
  isLaidOut,
  movable,
  moveCornerTo,
  outermost,
  placeAround,
  rowAxis,
  scaleTo,
  spread,
  turnAll,
} from "./designArrange";
import { DesignNumberField, readLength, readNumber, SideLetter } from "./DesignFields";
import { plainAngle } from "./designGeometry";
import type { DesignTree } from "./designTree";

interface ArrangeProps {
  readonly tree: DesignTree;
  /** What is selected. Fields that are for all of it leave out what is locked. */
  readonly ids: ReadonlyArray<string>;
  readonly disabled: boolean;
  readonly onChange: (operations: ReadonlyArray<DesignOperation>) => void;
}

/** Lines elements up with each other, or one with the frame it is in, and spaces several out. */
export function DesignAlignFields({ tree, ids, disabled, onChange }: ArrangeProps) {
  const gt = useGT();
  const count = isLaidOut(tree, ids) ? 0 : movable(tree, ids).length;
  const edges: ReadonlyArray<readonly [DesignEdge, IconComponent, string]> = [
    ["left", AlignStartVerticalIcon, gt`Align left`],
    ["center", AlignCenterVerticalIcon, gt`Align horizontal centers`],
    ["right", AlignEndVerticalIcon, gt`Align right`],
    ["top", AlignStartHorizontalIcon, gt`Align top`],
    ["middle", AlignCenterHorizontalIcon, gt`Align vertical centers`],
    ["bottom", AlignEndHorizontalIcon, gt`Align bottom`],
  ];
  const axis = rowAxis(tree, ids);
  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label={gt`Align`} className="flex justify-between">
        {edges.map(([edge, icon, label]) => (
          <ArrangeButton
            key={edge}
            icon={icon}
            label={label}
            disabled={disabled || !canAlign(tree, ids)}
            onClick={() => onChange(align(tree, ids, edge))}
          />
        ))}
        <ArrangeButton
          icon={AlignHorizontalDistributeCenterIcon}
          label={gt`Distribute horizontally`}
          disabled={disabled || count < 3}
          onClick={() => onChange(spread(tree, ids, "x"))}
        />
        <ArrangeButton
          icon={AlignVerticalDistributeCenterIcon}
          label={gt`Distribute vertically`}
          disabled={disabled || count < 3}
          onClick={() => onChange(spread(tree, ids, "y"))}
        />
      </div>
      {count < 2 ? null : (
        <div className="grid grid-cols-2 gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || count < 3}
            onClick={() => onChange(spread(tree, ids, axis))}
          >
            <T context="gives elements the same space between them">Distribute</T>
          </Button>
          <DesignNumberField
            label={
              axis === "x" ? gt`Horizontal space between them` : gt`Vertical space between them`
            }
            sign={
              axis === "x" ? <AlignHorizontalSpaceAroundIcon /> : <AlignVerticalSpaceAroundIcon />
            }
            value={gapBetween(tree, ids, axis)}
            read={readNumber}
            disabled={disabled}
            onCommit={(gap) => onChange(spread(tree, ids, axis, gap))}
          />
        </div>
      )}
    </div>
  );
}

function ArrangeButton({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  readonly icon: IconComponent;
  readonly label: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        />
      }
      label={label}
    >
      <Icon />
    </SharedTooltipTrigger>
  );
}

/** The place and the size of several elements, or of a group: what they hold is drawn to scale. */
export function DesignBoxFields({ tree, ids, disabled, onChange }: ArrangeProps) {
  const gt = useGT();
  const free = movable(tree, ids);
  const nodes = free.length > 0 ? free : outermost(tree, ids);
  const place = placeAround(tree, nodes);
  const corner = cornerAround(tree, nodes);
  const [first, ...others] = nodes;
  if (place === null || corner === null || first === undefined) return null;
  const { rotation } = first.outline;
  return (
    // Something else starts with fields of its own, never with what was being typed for this.
    <div key={ids.join(" ")} className="grid grid-cols-2 gap-2 text-sm">
      {(["x", "y"] as const).map((axis) => (
        <DesignNumberField
          key={axis}
          label={axis === "x" ? gt`Horizontal position` : gt`Vertical position`}
          sign={axis.toUpperCase()}
          value={corner[axis]}
          read={readNumber}
          disabled={disabled || isLaidOut(tree, ids)}
          onCommit={(value) => onChange(moveCornerTo(tree, ids, axis, value))}
        />
      ))}
      {(["width", "height"] as const).map((side) => (
        <DesignNumberField
          key={side}
          label={side === "width" ? gt`Width` : gt`Height`}
          sign={<SideLetter side={side} />}
          value={place[side]}
          read={readLength}
          disabled={disabled || place[side] === 0 || holdsLocked(nodes)}
          onCommit={(value) => onChange(scaleTo(tree, ids, side === "width" ? "x" : "y", value))}
        />
      ))}
      {others.length > 0 ? null : (
        <DesignNumberField
          label={gt`Rotation`}
          sign={<RotateCwIcon />}
          value={plainAngle(rotation)}
          read={readNumber}
          disabled={disabled}
          onCommit={(value) => onChange(turnAll(tree, ids, place.middle, value - rotation))}
        />
      )}
    </div>
  );
}
