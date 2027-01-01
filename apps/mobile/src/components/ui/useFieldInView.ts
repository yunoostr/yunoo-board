import { useRef } from "react";
import type { LayoutRectangle, ScrollViewInstance } from "react-native";

import { useBarOverlap } from "./useBarInset";

/** Room kept under the field being typed in. */
const FIELD_CLEARANCE = 12;

/**
 * Scrolls the field being typed in above the keyboard, on a screen too short for the whole form.
 * It only moves down to a hidden field, and never when the field already shows.
 */
export function useFieldInView<Field extends string>() {
  const scroll = useRef<ScrollViewInstance>(null);
  const top = -useBarOverlap();
  const place = useRef({ offset: null as number | null, height: 0, block: 0 });
  const fields = useRef<Partial<Record<Field, LayoutRectangle>>>({});
  const focused = useRef<Field | null>(null);
  const reveal = () => {
    const field = focused.current === null ? undefined : fields.current[focused.current];
    const { offset, height, block } = place.current;
    if (field === undefined || height === 0) return;
    const needed = block + field.y + field.height + FIELD_CLEARANCE - height;
    if (needed > (offset ?? top)) scroll.current?.scrollTo({ y: needed, animated: true });
  };
  return {
    scroll,
    onScroll: (y: number) => {
      place.current.offset = y;
    },
    /** The keyboard shortens the form when it opens. */
    onHeight: (height: number) => {
      place.current.height = height;
      reveal();
    },
    onBlock: (y: number) => {
      place.current.block = y;
    },
    onField: (field: Field, layout: LayoutRectangle) => {
      fields.current[field] = layout;
    },
    onFocus: (field: Field) => {
      focused.current = field;
      reveal();
    },
    onBlur: (field: Field) => {
      if (focused.current === field) focused.current = null;
    },
  };
}
