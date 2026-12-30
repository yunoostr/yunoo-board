import type { DesignElements } from "@yunoo/client-runtime/state/design";
import { T } from "gt-react";

import { useCombining } from "../combine/useCombining";
import { pageOf } from "../cursor/cursorSpots";
import { uprightAround } from "../designGeometry";
import { DesignShape } from "../DesignShape";
import { designTree, isInside, outlinePlace } from "../designTree";
import { fitted } from "../designView";
import { type DesignImageSource, useLoadedImages } from "../images/imageFiles";
import { useDesignFonts } from "../useDesignFonts";

const SIZE = { width: 192, height: 104 };

/** An element where it stands in a drawing, small: what is around it says what it is seen on. */
export function DesignElementPicture({
  source,
  elements,
  id,
}: {
  readonly source: DesignImageSource;
  readonly elements: DesignElements;
  readonly id: string;
}) {
  const fonts = useDesignFonts();
  const page = pageOf(elements, id);
  const { drawn: tree } = useCombining(page, () =>
    page === null ? null : designTree(elements, page, fonts),
  );
  const node = tree?.nodes.get(id);
  // An older drawing has images that the canvas may not show.
  useLoadedImages(source, node === undefined ? null : tree);
  if (tree === null || node === undefined) {
    return (
      <p
        className="flex max-w-full items-center justify-center rounded-md border border-border border-dashed px-3 text-center text-muted-foreground text-xs"
        style={SIZE}
      >
        <T>This element is not in the design.</T>
      </p>
    );
  }
  const { x, y, zoom } = fitted(uprightAround(outlinePlace(tree, node)), SIZE);
  const around = tree.top.find(({ element }) => isInside(tree, id, element.id));
  return (
    <div
      aria-hidden
      inert
      className="relative max-w-full overflow-hidden rounded-md border border-border bg-sidebar-control-surface dark:bg-sidebar/50"
      style={SIZE}
    >
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{
          transform: `translate(${SIZE.width / 2 - x * zoom}px, ${SIZE.height / 2 - y * zoom}px) scale(${zoom})`,
        }}
      >
        {around === undefined ? null : <DesignShape node={around} isOnPage writingId={null} />}
      </div>
    </div>
  );
}
