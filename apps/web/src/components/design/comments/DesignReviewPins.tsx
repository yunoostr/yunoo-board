import type { DesignCommentRow } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";

import { cn } from "~/lib/utils";

import { pointOfShare } from "../designGeometry";
import { DesignOutlines, zoomed } from "../DesignSelection";
import { type DesignTree, outlinePlace } from "../designTree";
import { PIN_CLASS } from "./DesignCommentPins";
import { REVIEWED_CLASS } from "./DesignReviewPanel";
import { reviewKey } from "./useDesignReview";

/** On each element that a bot changed for a comment, at its corner. */
export function DesignReviewPins({
  tree,
  rows,
  openKey,
  placeText,
  onOpen,
}: {
  readonly tree: DesignTree;
  readonly rows: ReadonlyArray<DesignCommentRow>;
  readonly openKey: string | null;
  readonly placeText: (elementId: string) => string;
  readonly onOpen: (row: DesignCommentRow) => void;
}) {
  const gt = useGT();
  return rows.map((row) => {
    const node = tree.nodes.get(row.elementId);
    if (node === undefined || row.state !== "made") return null;
    const key = reviewKey(row);
    const place = outlinePlace(tree, node);
    const corner = pointOfShare(place, { x: 1, y: 0 });
    const isOpen = key === openKey;
    return (
      <div key={key} className="contents">
        {isOpen ? <DesignOutlines places={[[row.elementId, place]]} /> : null}
        <button
          type="button"
          data-design-control
          aria-label={gt`Change of ${{ element: placeText(row.elementId) }}`}
          aria-pressed={isOpen}
          className={cn(
            PIN_CLASS,
            REVIEWED_CLASS,
            "absolute cursor-pointer border-2 border-white shadow-sm outline-none after:absolute after:-inset-2 focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-inset pointer-fine:after:hidden",
            isOpen && "z-10",
          )}
          style={{ left: zoomed(corner.x), bottom: zoomed(-corner.y) }}
          onClick={() => onOpen(row)}
        >
          <CheckIcon className="size-3.5" />
        </button>
      </div>
    );
  });
}
