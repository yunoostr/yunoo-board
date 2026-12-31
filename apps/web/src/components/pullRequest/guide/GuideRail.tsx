import type { PullRequestReviewGuideStop } from "@yunoo/contracts";
import { useGT, plural, part } from "gt-react";

import { GuideSteps } from "../../new-design/review/GuideSteps";

export function GuideRail({
  stops,
  position,
  seen,
  onSelect,
}: {
  stops: ReadonlyArray<PullRequestReviewGuideStop>;
  position: number;
  seen: ReadonlySet<number>;
  onSelect: (position: number) => void;
}) {
  const gt = useGT();
  const reviewed = seen.size;
  const progress = gt`${plural(
    { total: stops.length },
    {
      one: part`${{ reviewed }} of ${{ total: stops.length }} read`,
      other: part`${{ reviewed }} of ${{ total: stops.length }} read`,
    },
  )}`;

  return (
    <GuideSteps
      stops={stops}
      position={position}
      seen={seen}
      progress={progress}
      onSelect={onSelect}
    />
  );
}
