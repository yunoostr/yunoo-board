import { useGT } from "gt-react";
import { SlashIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { ColorHueSlider, ColorSaturationValuePlane } from "~/components/ui/color-picker";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { hexToHsv, type HsvColor, hsvToHex } from "~/lib/color";

/** Six digits: how see-through a color is stays as it was. */
const opaque = (color: string) => color.slice(0, 7).toLowerCase();

interface ColorChange {
  /** Shown on the drawing while a hand still looks for it. Null gives that up. */
  readonly onPreview: (color: string | null) => void;
  /** Once for each drag, or key held down. */
  readonly onCommit: (color: string) => void;
}

/** A swatch that opens the colors. */
export function DesignColorPicker({
  color,
  disabled,
  ...change
}: ColorChange & { readonly color: string | null; readonly disabled: boolean }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // Closed in the middle of a drag, nothing of it stays on the drawing.
        if (!next) change.onPreview(null);
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        render={
          <button
            type="button"
            aria-label={gt`Choose a color`}
            className="flex size-6 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-sm border border-foreground/20 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-64"
          />
        }
      >
        {color === null ? (
          <SlashIcon className="size-3.5" />
        ) : (
          <span className="size-full" style={{ backgroundColor: color }} />
        )}
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="start" sideOffset={8} padding="none">
        <ColorPanel color={color ?? "#d4d4d4"} isClosing={!open} {...change} />
      </PopoverPopup>
    </Popover>
  );
}

function ColorPanel({
  color,
  isClosing,
  onPreview,
  onCommit,
}: ColorChange & {
  readonly color: string;
  /** Still there while it fades out, with a drag that may go on. */
  readonly isClosing: boolean;
}) {
  const gt = useGT();
  const [hsv, setHsv] = useState(() => hexToHsv(opaque(color)));
  const [known, setKnown] = useState(color);
  const chosen = hsvToHex(hsv.h, hsv.s, hsv.v);
  if (known !== color) {
    setKnown(color);
    // Its own color comes back too, and a gray has lost its hue by then.
    if (chosen !== opaque(color)) setHsv(hexToHsv(opaque(color)));
  }
  /** Chosen and not sent yet. */
  const latest = useRef<string | null>(null);
  const change = (next: HsvColor) => {
    if (isClosing) return;
    setHsv(next);
    latest.current = hsvToHex(next.h, next.s, next.v) + color.slice(7);
    onPreview(latest.current);
  };
  const commit = () => {
    const last = latest.current;
    latest.current = null;
    if (last !== null && !isClosing) onCommit(last);
  };
  const giveUp = useEffectEvent(() => {
    if (latest.current !== null) onPreview(null);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the only sign that the whole panel went away in the middle of a drag
  useEffect(() => () => giveUp(), []);
  const label = gt`Color`;
  return (
    <div className="w-56" onKeyUp={commit}>
      <ColorSaturationValuePlane
        label={label}
        value={hsv}
        onChange={change}
        onInteractionEnd={commit}
        variant="edge"
      />
      <div className="p-3">
        <ColorHueSlider
          label={gt`Hue`}
          value={hsv.h}
          onChange={(h) => change({ ...hsv, h })}
          onInteractionEnd={commit}
        />
      </div>
    </div>
  );
}
