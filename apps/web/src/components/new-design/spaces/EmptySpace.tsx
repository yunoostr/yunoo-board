import { part, plural, useGT } from "gt-react";

import { useSpaceView, useWaitingElsewhere } from "~/state/spaces";
import { Button } from "../../ui/button";
import { useSpaceNavigation } from "./useSpaceNavigation";

/** Why an empty page may be so while one space is open; null when it shows them all. */
export function useOnlyHereText(): string | null {
  const gt = useGT();
  const { open } = useSpaceView();
  return open === null ? null : gt`Only what belongs to ${{ space: open.name }} shows here.`;
}

/** Under an inbox with nothing in it: what waits in the other spaces, and the way to it. */
export function WaitingElsewhere() {
  const gt = useGT();
  const count = useWaitingElsewhere(useSpaceView());
  const { enter } = useSpaceNavigation();
  if (count === 0) return null;
  return (
    <div className="flex flex-col items-center gap-3 text-center text-sm">
      <p role="status">
        {gt`${plural(
          { count },
          {
            one: part`${{ count }} request is waiting in other spaces.`,
            other: part`${{ count }} requests are waiting in other spaces.`,
          },
        )}`}
      </p>
      <Button size="compact" variant="outline" onClick={() => enter(null)}>
        {gt`See everything together`}
      </Button>
    </div>
  );
}
