import {
  DESIGN_FORMAT,
  type DesignElement,
  type DesignElementId,
  type DesignPagesEvent,
  type DesignTarget,
} from "@yunoo/contracts";
import * as Stream from "effect/Stream";

import type { DesignFiles } from "./DesignFiles.ts";

interface Known {
  readonly pages: ReadonlyMap<DesignElementId, string | null>;
  /** False while the parts of a file arrive. */
  readonly isWhole: boolean;
}

const isPage = ({ type, parentId }: DesignElement) => type === "page" && parentId === null;
const nameOf = ({ props }: DesignElement) =>
  typeof props.name === "string" && props.name.trim() !== "" ? props.name.trim() : null;

/** The pages of a file at each change of one, for a screen that does not show the drawing. */
export const designPagesOf = (files: DesignFiles["Service"], target: DesignTarget) =>
  files.events({ target, format: DESIGN_FORMAT }).pipe(
    Stream.mapAccum(
      (): Known => ({ pages: new Map(), isWhole: false }),
      (state, event): readonly [Known, ReadonlyArray<DesignPagesEvent>] => {
        const isFirst = event.type === "snapshot" && event.first;
        const touched = event.elements.filter(isPage);
        const deleted =
          event.type === "changed" ? event.deleted.filter((id) => state.pages.has(id)) : [];
        const isWhole = event.type === "changed" || event.last;
        const news = touched.filter(
          (page) => !state.pages.has(page.id) || state.pages.get(page.id) !== nameOf(page),
        );
        if (!isFirst && isWhole === state.isWhole && news.length + deleted.length === 0) {
          return [state, []];
        }
        const pages = new Map(isFirst ? [] : state.pages);
        for (const page of touched) pages.set(page.id, nameOf(page));
        for (const id of deleted) pages.delete(id);
        return [
          { pages, isWhole },
          isWhole ? [{ pages: [...pages].map(([id, name]) => ({ id, name })) }] : [],
        ];
      },
    ),
  );
