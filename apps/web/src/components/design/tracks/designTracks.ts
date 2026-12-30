import type { DesignOperation } from "@yunoo/contracts";
import { designTrackOf } from "@yunoo/shared/designTracks";

import { deleteAll } from "../designArrange";
import { updateOf } from "../designChanges";
import type { DesignNode, DesignTree } from "../designTree";

/** The tracks of a page from left to right. One alone leaves nothing to choose, so it is none. */
export function tracksOf({ top }: DesignTree): ReadonlyArray<DesignNode> {
  const tracks = top.filter(
    ({ element }) => designTrackOf(element) !== null && element.props.hidden !== true,
  );
  return tracks.length < 2
    ? []
    : tracks.toSorted((one, other) => one.box.x - other.box.x || one.box.y - other.box.y);
}

/** What a view of the whole page leaves free under it, in pixels: what is said of tracks, and the field. */
export const roomUnderTracks = (tree: DesignTree): number =>
  tracksOf(tree).length === 0 ? 0 : 150;

/** Leaves one track on the page, as any other frame. A locked one is not deleted: it stays so too. */
export function keepTrack(
  tree: DesignTree,
  id: string,
  seenRevision: number,
): ReadonlyArray<DesignOperation> {
  const tracks = tracksOf(tree).map(({ element }) => element);
  if (!tracks.some((track) => track.id === id)) return [];
  const others = tracks.filter((track) => track.id !== id).map((track) => track.id);
  const deleted = deleteAll(tree, others, seenRevision);
  const gone = new Set(deleted.flatMap((each) => (each.type === "delete" ? each.id : [])));
  const staying = tracks.filter((track) => !gone.has(track.id));
  return [...deleted, ...staying.map((track) => updateOf(track, { track: null }))];
}
