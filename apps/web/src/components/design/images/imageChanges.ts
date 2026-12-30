import type { DesignProps } from "@yunoo/contracts";

import { randomUUID } from "~/lib/utils";

import { createAll } from "../designChanges";
import { intoSpace } from "../designGeometry";
import { type DesignTree, holderAt, spaceOf } from "../designTree";
import type { DesignPoint, DesignSize } from "../designView";

/** How far from the one before it each image is put down, so none hides another. */
export const STEP = 24;
const LONGEST_NAME = 200;

/** A file is called `image.png` when it comes from the clipboard, which says nothing. */
export const nameOfImage = (fileName: string) => {
  const name = fileName.replace(/\.[a-z0-9]{1,5}$/i, "").trim();
  return name === "" || name.toLowerCase() === "image" ? undefined : name.slice(0, LONGEST_NAME);
};

export interface PlacedImage {
  readonly asset: string;
  readonly size: DesignSize;
  readonly name?: string | undefined;
}
/**
 * New images around a point of the page, in the frame that is there. Each has its own size, or is
 * smaller where that would not fit in the frame, or in `room` on the page itself.
 */
export function placeImages(
  tree: DesignTree,
  images: ReadonlyArray<PlacedImage>,
  at: DesignPoint,
  room: DesignSize,
) {
  const holder = holderAt(tree, at);
  const { width, height } = tree.nodes.get(holder)?.box ?? room;
  const middle = intoSpace(spaceOf(tree, holder), at);
  const made = images.map(({ asset, size, name }, index) => {
    const scale = Math.min(1, width / size.width, height / size.height);
    const [across, down] = [size.width, size.height].map((side) =>
      Math.max(1, Math.round(side * scale)),
    ) as [number, number];
    const props: DesignProps = {
      ...(name !== undefined && { name }),
      x: Math.round(middle.x - across / 2) + index * STEP,
      y: Math.round(middle.y - down / 2) + index * STEP,
      width: across,
      height: down,
      asset,
    };
    return { id: randomUUID(), type: "image", props };
  });
  return { operations: createAll(tree, holder, made), ids: made.map(({ id }) => id) };
}
