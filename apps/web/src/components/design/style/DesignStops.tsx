import { useGT } from "gt-react";
import { MinusIcon, PlusIcon } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useRef } from "react";

import { Button } from "~/components/ui/button";
import { cn, randomUUID } from "~/lib/utils";

import { colorAt, type DesignStop } from "../designPaint";
import { useShare } from "./DesignStyleParts";
import { type DesignChange, useLookedFor } from "./useLookedFor";

/** Settings of the stops that change, by id. Null takes one away. */
export type DesignStopsPatch = Readonly<
  Record<
    string,
    { readonly at?: number; readonly color?: string; readonly colorId?: string } | null
  >
>;

/** Half of what is held on the bar, in pixels: its ends stay on it. */
const HALF = 8;
const inBar = (at: number) => `calc(${at} * (100% - ${2 * HALF}px) + ${HALF}px)`;
const hundredth = (at: number) => Math.round(Math.min(1, Math.max(0, at)) * 100) / 100;

/** The colors of a gradient on a bar, where each one can be moved, and the one whose color is set. */
export function DesignStops({
  stops,
  selected,
  disabled,
  isClosing,
  onSelect,
  ...change
}: DesignChange<DesignStopsPatch> & {
  readonly stops: ReadonlyArray<DesignStop>;
  readonly selected: DesignStop;
  readonly disabled: boolean;
  readonly isClosing: boolean;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const share = useShare();
  const bar = useRef<HTMLDivElement>(null);
  const held = useRef<number | null>(null);
  const { look, keep, onKeyUp } = useLookedFor(change, isClosing);
  const atPointer = ({ clientX }: PointerEvent) => {
    const { left, width } = bar.current!.getBoundingClientRect();
    return hundredth((clientX - left - HALF) / Math.max(1, width - 2 * HALF));
  };
  const add = (at: number) => {
    const id = randomUUID();
    change.onCommit({ [id]: { at, color: colorAt(stops, at) } });
    onSelect(id);
  };
  const remove = () => {
    if (stops.length <= 2) return null;
    const index = stops.indexOf(selected);
    const near = (stops[index - 1] ?? stops[index + 1]!).id;
    onSelect(near);
    change.onCommit({ [selected.id]: null });
    return near;
  };
  const letGo = (event: PointerEvent) => {
    if (held.current !== event.pointerId) return;
    held.current = null;
    keep();
  };
  const onKeyDown = (event: KeyboardEvent, { id, at }: DesignStop) => {
    const step = event.shiftKey ? 0.1 : 0.01;
    const steps: Readonly<Record<string, number>> = {
      ArrowRight: at + step,
      ArrowUp: at + step,
      ArrowLeft: at - step,
      ArrowDown: at - step,
      Home: 0,
      End: 1,
    };
    const next = steps[event.key];
    if (next !== undefined) look({ [id]: { at: hundredth(next) } });
    else if (event.key === "Delete" || event.key === "Backspace") {
      // The one that has the focus goes away with it.
      const near = remove();
      const sliders = bar.current?.querySelectorAll<HTMLElement>("[data-stop]") ?? [];
      for (const slider of sliders) if (slider.dataset.stop === near) slider.focus();
    } else return;
    event.preventDefault();
  };
  const index = stops.indexOf(selected);
  const next = stops[index + 1] ?? stops[index - 1] ?? selected;
  return (
    <div className="flex items-center gap-1 px-3 pt-3">
      <div
        ref={bar}
        role="group"
        aria-label={gt`Colors of the gradient`}
        className="relative h-6 min-w-0 flex-1 touch-none pointer-coarse:h-9"
        onPointerDown={(event) => {
          if (!disabled && event.button === 0 && !event.defaultPrevented) add(atPointer(event));
        }}
      >
        <span
          aria-hidden
          className="absolute inset-x-0 top-1/2 h-2.5 -translate-y-1/2 rounded-full ring-1 ring-black/12 ring-inset"
          style={{
            background: `linear-gradient(to right, ${[stops[0]!, ...stops, stops.at(-1)!]
              .map(({ color, at }) => `${color} ${inBar(at)}`)
              .join(", ")})`,
          }}
        />
        {/* In an order that a drag does not change: the browser lets go of what is moved around. */}
        {stops
          .toSorted((one, other) => (one.id < other.id ? -1 : 1))
          .map((stop) => (
            <span
              key={stop.id}
              role="slider"
              data-stop={stop.id}
              tabIndex={0}
              aria-label={gt`Place of the color ${{ color: stop.color }}`}
              aria-disabled={disabled}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(stop.at * 100)}
              aria-valuetext={share(stop.at)}
              onFocus={() => onSelect(stop.id)}
              onKeyDown={(event) => {
                if (!disabled) onKeyDown(event, stop);
              }}
              onKeyUp={onKeyUp}
              onPointerDown={(event) => {
                // Not a press on the bar, which adds a color.
                event.preventDefault();
                event.currentTarget.focus({ preventScroll: true });
                if (disabled || event.button !== 0 || held.current !== null) return;
                held.current = event.pointerId;
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (held.current === event.pointerId) look({ [stop.id]: { at: atPointer(event) } });
              }}
              onPointerUp={letGo}
              onPointerCancel={letGo}
              onLostPointerCapture={letGo}
              className={cn(
                "absolute top-1/2 size-4 -translate-1/2 cursor-pointer rounded-full border-2 border-white outline-none after:absolute after:-inset-1 focus-visible:border-ring pointer-coarse:after:-inset-2.5",
                stop.id === selected.id ? "z-1 ring-2 ring-primary" : "ring-1 ring-black/40",
              )}
              style={{ left: inBar(stop.at), backgroundColor: stop.color }}
            />
          ))}
      </div>
      {disabled ? null : (
        <>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Add a color`}
            onClick={() => add(hundredth((selected.at + next.at) / 2))}
          >
            <PlusIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Remove this color`}
            disabled={stops.length <= 2}
            onClick={remove}
          >
            <MinusIcon />
          </Button>
        </>
      )}
    </div>
  );
}
