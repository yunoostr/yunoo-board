/**
 * Notes and lines that hang on elements, for an app that knows neither: a sheet with its text on it,
 * and a straight line where the line goes.
 */
import { type DesignElement, DesignElementId } from "@yunoo/contracts";
import { isRoutedLine } from "@yunoo/shared/designArrows";
import { withoutCombinations } from "@yunoo/shared/designCombine";
import { withoutMasks } from "@yunoo/shared/designMask";
import { DESIGN_NOTE, isDesignNote } from "@yunoo/shared/designNotes";

import { placesOf } from "../mcp/toolkits/design/designPlaces.ts";
import { designTree } from "../mcp/toolkits/design/designTree.ts";
import { withEstimate } from "../mcp/toolkits/design/textSizes.ts";

/** What stays with the sheet of a note. The rest is of its text. */
const OF_SHEET = [
  "name",
  "x",
  "y",
  "rotation",
  "opacity",
  "blend",
  "hidden",
  "locked",
  "sizing",
  "link",
];

/**
 * What an app that reads files up to the format `known` gets of a newer one. `elements` are as they are
 * drawn, each with its own values: see `drawnDesign`.
 */
export const forFormat = (
  known: number,
  elements: ReadonlyArray<DesignElement>,
): ReadonlyArray<DesignElement> => {
  const whole = known < 4 ? withoutMasks(withoutCombinations(elements), elements) : elements;
  return known < 5 ? withoutNotes(whole) : whole;
};

function withoutNotes(elements: ReadonlyArray<DesignElement>): ReadonlyArray<DesignElement> {
  if (!elements.some((element) => isDesignNote(element) || isRoutedLine(element))) return elements;
  const { lineAt } = placesOf(designTree(elements));
  return elements.flatMap((element) => {
    if (isRoutedLine(element)) {
      const { from: _from, to: _to, curved: _curved, ...props } = element.props;
      const { rotation, ...place } = lineAt(element);
      return { ...element, props: { ...props, ...place, rotation: rotation ?? 0 } };
    }
    return isDesignNote(element) ? plainNote(element) : element;
  });
}

function plainNote(note: DesignElement): ReadonlyArray<DesignElement> {
  const { note: color, fontSize, ...props } = withEstimate(note).props;
  const letters = typeof fontSize === "number" ? fontSize : 16;
  const [padding, radius] = [DESIGN_NOTE.padding * letters, DESIGN_NOTE.radius * letters];
  const { width, height } = props;
  const entries = Object.entries(props);
  const id = DesignElementId.make(`${note.id.slice(0, 58)}-text`);
  return [
    {
      ...note,
      type: "frame",
      props: {
        ...Object.fromEntries(entries.filter(([key]) => OF_SHEET.includes(key))),
        ...(width !== undefined && { width }),
        ...(height !== undefined && { height }),
        fills: { note: { order: "a0", kind: "solid", color: color! } },
        corners: { topLeft: radius, topRight: radius, bottomRight: radius, bottomLeft: radius },
      },
    },
    {
      ...note,
      id,
      parentId: note.id,
      type: "text",
      props: {
        ...Object.fromEntries(entries.filter(([key]) => !OF_SHEET.includes(key))),
        fontSize: letters,
        x: padding,
        y: padding,
        width: typeof width === "number" ? Math.max(0, width - 2 * padding) : 0,
        height: typeof height === "number" ? Math.max(0, height - 2 * padding) : 0,
        grow: "height",
      },
    },
  ];
}
