import { T, useGT } from "gt-react";
import { useId } from "react";

import { Button } from "~/components/ui/button";

import type { DesignNode, DesignTree } from "../designTree";
import { DesignSection } from "../style/DesignStyleParts";
import { canMask } from "./maskShapes";

/** Cuts elements along the shape in front of them, and a way back from it. */
export function MaskFields({
  tree,
  ids,
  selected,
  disabled,
  onTurn,
}: {
  readonly tree: DesignTree;
  readonly ids: ReadonlyArray<string>;
  /** The selected element, when there is only one. */
  readonly selected: DesignNode | null;
  readonly disabled: boolean;
  /** Makes one, or takes the selected one away. */
  readonly onTurn: () => void;
}) {
  const gt = useGT();
  const hint = useId();
  const isMask = selected?.element.type === "mask";
  if (!isMask && !canMask(tree, ids)) return null;
  return (
    <DesignSection
      title={gt({ context: "a shape that cuts what is with it" })`Mask`}
      isEmpty={false}
    >
      <Button
        size="sm"
        variant="outline"
        disabled={disabled}
        aria-describedby={hint}
        onClick={onTurn}
      >
        {isMask ? <T>Remove the mask</T> : <T>Use as a mask</T>}
      </Button>
      <p id={hint} className="text-muted-foreground text-xs">
        {!isMask ? (
          <T>The shape in front cuts the rest, and is no longer drawn itself.</T>
        ) : selected.mask === undefined ? (
          <T>No shape cuts anything here: it is hidden, or gone.</T>
        ) : (
          <T>Double-click what is inside to move or crop it. Removing the mask loses nothing.</T>
        )}
      </p>
    </DesignSection>
  );
}
