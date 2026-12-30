import { designTrackOf } from "@yunoo/shared/designTracks";
import { T, useGT } from "gt-react";

import { Button } from "~/components/ui/button";

import { uprightAround } from "../designGeometry";
import { zoomed } from "../DesignSelection";
import { type DesignTree, outlinePlace } from "../designTree";
import { useScreenName } from "../links/useScreenName";
import { tracksOf } from "./designTracks";

/**
 * Under each track, on the canvas's layer of screen pixels: its title, its idea, and what keeps it.
 */
export function TrackMarks({
  tree,
  onKeep,
}: {
  readonly tree: DesignTree;
  /** Null where the design cannot be changed. */
  readonly onKeep: ((id: string) => void) | null;
}) {
  const gt = useGT();
  const nameOf = useScreenName();
  return tracksOf(tree).map((node) => {
    const { element } = node;
    const { x, y, width, height } = uprightAround(outlinePlace(tree, node));
    const name = nameOf(element);
    return (
      <div
        key={element.id}
        data-design-track={element.id}
        // Below the size that a selected frame shows under it.
        className="@container/track pointer-events-none absolute mt-9"
        style={{ left: zoomed(x), top: zoomed(y + height), width: zoomed(width) }}
      >
        {/* Smaller than that, the buttons of two tracks would be over each other. */}
        <div className="hidden flex-col items-start gap-2 @min-[5.5rem]/track:flex @min-[13rem]/track:flex-row @min-[13rem]/track:justify-between @min-[13rem]/track:gap-4">
          <div className="w-full min-w-0 @min-[13rem]/track:w-auto">
            <p className="truncate font-medium text-sm">{name}</p>
            <p className="line-clamp-3 text-muted-foreground text-xs wrap-anywhere">
              {designTrackOf(element)}
            </p>
          </div>
          {onKeep === null ? null : (
            <Button
              data-design-control
              size="sm"
              variant="outline"
              className="pointer-events-auto"
              aria-label={gt`Keep ${{ name }}`}
              onClick={() => onKeep(element.id)}
            >
              <T context="chooses one of several directions of a design">Keep</T>
            </Button>
          )}
        </div>
      </div>
    );
  });
}
