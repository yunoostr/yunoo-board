import type { DesignProps } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { DesignPlace } from "./designGeometry";
import { textOf, textStyle } from "./designText";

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
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => textOf(props));
  const finish = useRef<((how: "key" | "left") => void) | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- hands what is typed by now to the cleanup below, which runs after the last render
  useLayoutEffect(() => {
    finish.current = (how) => {
      finish.current = null;
      onDone(text, how);
    };
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the field takes the keys as soon as it is there, and a panel closed with a shortcut takes it away without a blur
  useEffect(() => {
    const typing = field.current;
    typing?.focus({ preventScroll: true });
    typing?.select();
    return () => {
      // In development React also runs this once while the field stays.
      if (typing?.isConnected === false) finish.current?.("left");
    };
  }, []);
  const style = textStyle(props);
  const isGrowing = props.grow === "width";
  return (
    <div
      data-design-control
      className="absolute grid origin-top-left"
      style={{
        left: place.middle.x - place.width / 2,
        top: place.middle.y - place.height / 2,
        minWidth: isGrowing ? 2 : undefined,
        width: isGrowing ? undefined : place.width,
        ...(place.angle !== 0 && {
          transform: `rotate(${place.angle}deg)`,
          transformOrigin: `${place.width / 2}px ${place.height / 2}px`,
        }),
      }}
    >
      <div aria-hidden className="invisible" style={style}>
        {/* A last empty line takes its room too. */}
        {`${text}\u200b`}
      </div>
      <textarea
        ref={field}
        aria-label={gt`Text`}
        value={text}
        maxLength={100_000}
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => finish.current?.("left")}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          finish.current?.("key");
        }}
        className="absolute inset-0 size-full resize-none select-text overflow-hidden bg-transparent p-0 outline-none"
        style={style}
      />
    </div>
  );
}
