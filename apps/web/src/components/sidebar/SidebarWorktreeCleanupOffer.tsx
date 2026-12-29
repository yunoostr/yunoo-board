import { part, plural, T, useGT } from "gt-react";

import { formatBytes } from "../../lib/formatBytes";
import { Button } from "../ui/button";

/** Offers cleanup once finished worktrees fill the disk. It says what goes before the button. */
export function WorktreeCleanupOffer({
  count,
  bytes,
  reclaimableBytes,
  onEnable,
  onLater,
}: {
  readonly count: number;
  readonly bytes: number;
  readonly reclaimableBytes: number;
  readonly onEnable: () => void;
  readonly onLater: () => void;
}) {
  const gt = useGT();
  const size = formatBytes(bytes);
  return (
    <div className="mx-(--sidebar-row-content-inset) shrink-0 rounded-lg border border-border/60 bg-card/40 p-2.5 text-2xs leading-4">
      <p className="text-xs font-medium text-foreground">
        {gt`${{ size: formatBytes(reclaimableBytes) }} can be freed`}
      </p>
      <p className="mt-1 text-muted-foreground">
        {gt`${plural(
          { count },
          {
            one: part`${{ count }} working copy takes ${{ size }}. Cleanup deletes the ones whose pull request is merged, never unsent work.`,
            other: part`${{ count }} working copies take ${{ size }}. Cleanup deletes the ones whose pull request is merged, never unsent work.`,
          },
        )}`}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button size="xs" onClick={onEnable}>
          <T>Turn on</T>
        </Button>
        <Button variant="ghost" size="xs" onClick={onLater}>
          <T>Later</T>
        </Button>
      </div>
    </div>
  );
}
