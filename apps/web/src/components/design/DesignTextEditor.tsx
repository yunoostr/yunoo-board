import type { DesignProps } from "@yunoo/contracts";
import { DESIGN_NOTE, isDesignNote } from "@yunoo/shared/designNotes";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import type { DesignPlace } from "./designGeometry";
import { noteStyle } from "./DesignShape";
import { textOf, textStyle } from "./designText";
import { DesignListLines } from "./text/DesignListLines";
import { listItems } from "./text/designLists";
import { useUnsentText } from "./useUnsentText";

/** Above the first line and under the last one. */
const ROOM = "0.4em";

/**
 * Typing right where the text is drawn, on the layer of the page. An invisible copy of what is typed
 * gives the field its size, as the drawing will have it.
 */
export function DesignTextEditor({
  props,
  place,
  onDone,
}: {
  readonly props: DesignProps;
  readonly place: DesignPlace;
  /** Called once, with what is typed by then. */
  readonly onDone: (text: string, how: "key" | "left") => void;
}) {
  const gt = useGT();
  const typing = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => textOf(props));
  const isEscaped = useRef(false);
  const { field } = useUnsentText((last) => onDone(last, "left"));
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- takes the keys as soon as it is there, without scrolling the canvas as autoFocus would
  useEffect(() => {
    typing.current?.focus({ preventScroll: true });
    typing.current?.select();
  }, []);
  const style = textStyle(props);
  const isGrowing = props.grow === "width";
  const isNote = isDesignNote({ type: "text", props });
  const items = listItems(props, [{ id: "typed", order: "a0", text, settings: {} }]);
  return (
    <div
      data-design-control
      className="absolute grid origin-top-left"
      style={{
        left: place.middle.x - place.width / 2,
        top: place.middle.y - place.height / 2,
        ...noteStyle({ type: "text", props }),
        minWidth: isGrowing ? 2 : undefined,
        width: isGrowing ? undefined : place.width,
        ...(place.angle !== 0 && {
          transform: `rotate(${place.angle}deg)`,
          transformOrigin: `${place.width / 2}px ${place.height / 2}px`,
        }),
      }}
    >
      <div aria-hidden className="invisible" style={style}>
        {items === null ? (
          // A last empty line takes its room too.
          `${text}\u200b`
        ) : (
          <DesignListLines items={items} hidesText />
        )}
      </div>
      <textarea
        ref={typing}
        aria-label={gt`Text`}
        value={text}
        maxLength={100_000}
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
        {...field}
        // The browser scrolls to a new line before the field has grown for it. Letters of some fonts go
        // past their line, so a part of that would stay, and move the words off where they are drawn.
        onScroll={(event) => {
          event.currentTarget.scrollTop = 0;
        }}
        onBlur={(event) => onDone(event.target.value, isEscaped.current ? "key" : "left")}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          isEscaped.current = true;
          event.currentTarget.blur();
        }}
        className="absolute inset-x-0 w-full resize-none select-text overflow-hidden bg-transparent px-0 outline-none"
        style={{
          ...style,
          ...(isNote && { padding: undefined, paddingInlineEnd: `${DESIGN_NOTE.padding}em` }),
          paddingInlineStart: isNote
            ? `calc(${DESIGN_NOTE.padding}em + ${items?.[0]?.style.marginInlineStart ?? "0px"})`
            : items?.[0]?.style.marginInlineStart,
          // A field cuts what goes past it, and the letters of some fonts go past their line.
          paddingBlock: isNote ? `calc(${ROOM} + ${DESIGN_NOTE.padding}em)` : ROOM,
          top: `-${ROOM}`,
          height: `calc(100% + 2 * ${ROOM})`,
        }}
      />
    </div>
  );
}
