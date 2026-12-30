import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { savedColorIn } from "@yunoo/shared/designLibrary";
import { T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import { type DesignLibrary, savedName } from "./designLibrary";

export const SWATCH_CLASS =
  "h-7 w-full cursor-pointer rounded-md border border-foreground/20 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-9";

/** The saved colors that a color can follow, and a way to save the one it is. */
export function SavedColors({
  library: { colors, mode },
  colorId,
  onChoose,
  onSave,
}: {
  readonly library: DesignLibrary;
  readonly colorId: DesignProps[string] | undefined;
  readonly onChoose: (color: DesignElement) => void;
  readonly onSave: (name: string) => void;
}) {
  const gt = useGT();
  const title = gt`Saved colors`;
  const isFollowing = colors.some(({ id }) => id === colorId);
  return (
    <div role="group" aria-label={title} className="px-3 pb-3">
      <div className="flex h-6 items-center justify-between pb-1.5 text-muted-foreground text-xs">
        <p>{title}</p>
        {isFollowing ? null : (
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => onSave(gt`Color ${{ number: colors.length + 1 }}`)}
          >
            <PlusIcon />
            <T context="keeps this color for the whole design">Save this one</T>
          </Button>
        )}
      </div>
      <div className="grid grid-cols-6 gap-1.5">
        {colors.map((each) => {
          const name = savedName(each) ?? gt`Untitled`;
          return (
            <SharedTooltipTrigger
              key={each.id}
              label={name}
              render={
                <button
                  type="button"
                  aria-label={name}
                  aria-pressed={each.id === colorId}
                  onClick={() => {
                    if (each.id !== colorId) onChoose(each);
                  }}
                  className={`${SWATCH_CLASS} aria-pressed:border-popover aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-inset`}
                  style={{ backgroundColor: savedColorIn(each, mode) }}
                />
              }
            />
          );
        })}
      </div>
    </div>
  );
}
