/** The colors and the text styles that a file has saved, as the panel lists and changes them. */
import { type DesignElements, designChildren } from "@yunoo/client-runtime/state/design";
import {
  DESIGN_TEXT_STYLE_SETTINGS,
  type DesignElement,
  DesignElementId,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import {
  DESIGN_LIBRARY,
  type DesignColorMode,
  savedColorIn,
  textStyleSettings,
} from "@yunoo/shared/designLibrary";
import { placeDesignElements } from "@yunoo/shared/designOrder";
import { createContext } from "react";

import { randomUUID } from "~/lib/utils";

import { makeRoom } from "../designChanges";
import type { DesignSettings } from "../designPaint";
import { runsOf } from "../designText";

type Operations = ReadonlyArray<DesignOperation>;

/** What `color` becomes when it follows a saved color, and the saved color when it is new. */
export type LinkColor = (
  link: { readonly color: string; readonly colorId: string },
  also?: Operations,
) => void;

export interface DesignLibrary {
  readonly colors: ReadonlyArray<DesignElement>;
  readonly styles: ReadonlyArray<DesignElement>;
  /** What the saved colors are where the selected element is. */
  readonly mode: DesignColorMode;
  /** The operations that save something new, last of its kind. */
  readonly make: (type: "color" | "text-style", props: DesignProps) => NewSaved;
}
export interface NewSaved {
  readonly id: string;
  readonly operations: Operations;
}

/** Null for a server that saves nothing for a whole file. */
export const DesignLibraryContext = createContext<DesignLibrary | null>(null);

export function designLibrary(elements: DesignElements, mode: DesignColorMode): DesignLibrary {
  const all = designChildren(elements, DESIGN_LIBRARY);
  const ofType = (type: string) => all.filter((element) => element.type === type);
  return {
    colors: ofType("color"),
    styles: ofType("text-style"),
    mode,
    make: (type, props) => {
      const id = randomUUID();
      const { orders, moved } = placeDesignElements(all, all.length);
      return {
        id,
        operations: [
          ...makeRoom(all, moved),
          {
            type: "create",
            id: DesignElementId.make(id),
            parentId: DESIGN_LIBRARY,
            order: orders[0]!,
            elementType: type,
            props,
          },
        ],
      };
    },
  };
}

/** What a saved color or style is called. Null when nobody named it. */
export const savedName = ({ props }: DesignElement): string | null =>
  typeof props.name === "string" && props.name.trim() !== "" ? props.name : null;

/** The saved color or style that `id` names, as long as the library lists it. */
export const savedIn = (list: ReadonlyArray<DesignElement>, id: DesignProps[string] | undefined) =>
  list.find((element) => element.id === id);

/** `color` with the value of a saved one, as see-through as it was. */
export const linkTo = (color: string, saved: DesignElement, mode: DesignColorMode) => ({
  color: savedColorIn(saved, mode) + color.slice(7),
  colorId: saved.id,
});

/** What makes a whole text follow a style: parts of it that say otherwise no longer do. */
export function textStylePatch(
  props: DesignProps,
  style: Pick<DesignElement, "props"> & { readonly id: string },
): DesignProps {
  const own = runsOf(props).flatMap(({ id, settings }) => {
    const said = DESIGN_TEXT_STYLE_SETTINGS.filter((key) => key in settings);
    return said.length === 0
      ? []
      : [[id, Object.fromEntries(said.map((key) => [key, null]))] as const];
  });
  return {
    ...textStyleSettings(style.props),
    textStyle: style.id,
    ...(own.length > 0 && { runs: Object.fromEntries(own) }),
  };
}

/** The settings that a text shows, for a style made of them: those of its first part where it has some. */
export function styleOfText(props: DesignProps): DesignProps {
  const said = { ...props, ...runsOf(props)[0]?.settings };
  return Object.fromEntries(
    Object.entries(textStyleSettings(said)).filter(([, value]) => value !== null),
  );
}

/** What a color is called: the name of the saved one it follows, or its value. */
export const colorName = (
  library: DesignLibrary | null,
  { color, colorId }: DesignSettings,
): string => {
  const saved = savedIn(library?.colors ?? [], colorId);
  return (saved && savedName(saved)) ?? String(color);
};
