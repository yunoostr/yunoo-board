import type { DesignElement, DesignOperation } from "@yunoo/contracts";
import { useLayoutEffect, useRef } from "react";

import { rewrite } from "../designChanges";
import { designTree, isLocked } from "../designTree";
import type { TextFont } from "./designFonts";
import { fontPatch } from "./fontsOfText";

interface Drawing {
  /** The elements without a preview. */
  readonly saved: ReadonlyMap<string, DesignElement>;
  readonly canEdit: boolean;
  /** Goes up when a font comes in. */
  readonly fonts: number;
  readonly change: (operations: ReadonlyArray<DesignOperation>) => boolean;
}

/** Returns false when the text is gone, or can no longer be changed. */
export type WriteWithFont = (id: string, font: TextFont) => boolean;

/**
 * Writes a text with a font that had to come in first. By then another page may be open, or an older
 * version, and the text may be gone: it is found again in the drawing as it is, and nothing is
 * selected or shown, so whoever does something else is left to it.
 */
export function useFontWriter(drawing: Drawing): WriteWithFont {
  const now = useRef(drawing);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- gives what ends later the drawing of its own time
  useLayoutEffect(() => {
    now.current = drawing;
  });
  return (id, font) => {
    const { saved, canEdit, fonts, change } = now.current;
    let page = saved.get(id);
    while (page !== undefined && page.parentId !== null) page = saved.get(page.parentId);
    if (!canEdit || page === undefined) return false;
    const tree = designTree(saved, page.id, fonts);
    const node = tree.nodes.get(id);
    if (node === undefined || isLocked(tree, id)) return false;
    change(rewrite(tree, node, fontPatch(node.element.props, font)));
    return true;
  };
}
