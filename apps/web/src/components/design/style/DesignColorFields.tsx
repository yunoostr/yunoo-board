import type { DesignProps } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { PipetteIcon } from "lucide-react";
import { type ReactNode, use, useState } from "react";

import { Button } from "~/components/ui/button";
import { ColorHueSlider, ColorSaturationValuePlane } from "~/components/ui/color-picker";
import { hexToHsv, type HsvColor, hsvToHex } from "~/lib/color";

import { readColor } from "../designColor";
import { DesignField } from "../DesignFields";
import { DesignLibraryContext, type LinkColor, linkTo } from "../library/designLibrary";
import { SavedColors } from "../library/SavedColors";
import { DesignOpacityField } from "./DesignStyleParts";
import { type DesignChange, useLookedFor } from "./useLookedFor";

/** Six digits: how see-through a color is stays as it was. */
const opaque = (color: string) => color.slice(0, 7).toLowerCase();

interface EyeDropperWindow {
  /** Only some browsers have it, and TypeScript does not know it. */
  readonly EyeDropper?: new () => { readonly open: () => Promise<{ readonly sRGBHex: string }> };
}
/** The color of a point of the screen that the person picks. Null when they give up. */
const pickedOnScreen = async (): Promise<string | null> => {
  const { EyeDropper } = window as Window & EyeDropperWindow;
  if (EyeDropper === undefined) return null;
  const picked = await new EyeDropper().open().catch(() => null);
  return picked === null ? null : readColor(picked.sRGBHex);
};

/** Everything that chooses one color. Only its values are left when nothing can be changed. */
export function DesignColorFields({
  color,
  opacity,
  opacityLabel,
  disabled,
  isClosing,
  fileColors,
  onOpacity,
  children,
  colorId,
  onLink,
  ...change
}: DesignChange<string> & {
  /** `#rrggbb`, with two more digits when the color itself is see-through. */
  readonly color: string;
  /** Absent for a color that is always whole. */
  readonly opacity?: number;
  readonly opacityLabel?: string;
  readonly disabled: boolean;
  readonly isClosing: boolean;
  readonly fileColors: () => ReadonlyArray<string>;
  readonly onOpacity?: (opacity: number) => void;
  /** The saved color that it follows. */
  readonly colorId?: DesignProps[string] | undefined;
  /** Makes it follow a saved color. Absent for a saved color itself. */
  readonly onLink?: LinkColor;
  /** Settings next to the color. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const title = gt`Colors of the file`;
  // As they were when this opened: a color would move under the hand that chooses it.
  const [all] = useState(fileColors);
  const library = use(DesignLibraryContext);
  const saved = new Set(
    library?.colors.flatMap(({ props }) => [props.light, props.dark].map(String)) ?? [],
  );
  const known = onLink === undefined ? all : all.filter((each) => !saved.has(each));
  const choose = (next: string) => {
    if (next !== color.toLowerCase()) change.onCommit(next);
  };
  return (
    <>
      {disabled ? null : <ColorPanel color={color} isClosing={isClosing} {...change} />}
      <div className="grid grid-cols-2 gap-2 px-3 pt-3 pb-3">
        <DesignField
          disabled={disabled}
          spellCheck={false}
          aria-label={gt`Color`}
          value={color}
          onCommit={(next) => {
            const read = readColor(next);
            if (read !== null) choose(read);
          }}
        />
        {opacity === undefined || opacityLabel === undefined || onOpacity === undefined ? null : (
          <DesignOpacityField
            label={opacityLabel}
            value={opacity}
            disabled={disabled}
            onCommit={onOpacity}
          />
        )}
        {children}
        {disabled || !("EyeDropper" in window) ? null : (
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              const picked = await pickedOnScreen();
              if (picked !== null) choose(picked + color.slice(7));
            }}
          >
            <PipetteIcon />
            <T context="takes a color from the screen">Pick</T>
          </Button>
        )}
      </div>
      {disabled || library === null || onLink === undefined ? null : (
        <SavedColors
          library={library}
          colorId={colorId}
          onChoose={(each) => onLink(linkTo(color, each, library.mode))}
          onSave={(name) => {
            const { id, operations } = library.make("color", { name, light: opaque(color) });
            onLink({ color, colorId: id }, operations);
          }}
        />
      )}
      {disabled || known.length === 0 ? null : (
        <div role="group" aria-label={title} className="px-3 pb-3">
          <p className="pb-1.5 text-muted-foreground text-xs">{title}</p>
          <div className="grid grid-cols-6 gap-1.5">
            {known.map((each) => (
              <button
                key={each}
                type="button"
                aria-label={each}
                aria-pressed={each === opaque(color)}
                onClick={() => choose(each + color.slice(7))}
                className="h-7 cursor-pointer rounded-md border border-foreground/20 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-9"
                style={{ backgroundColor: each }}
              />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function ColorPanel({
  color,
  isClosing,
  ...change
}: DesignChange<string> & { readonly color: string; readonly isClosing: boolean }) {
  const gt = useGT();
  const [hsv, setHsv] = useState(() => hexToHsv(opaque(color)));
  const [known, setKnown] = useState(color);
  const chosen = hsvToHex(hsv.h, hsv.s, hsv.v);
  if (known !== color) {
    setKnown(color);
    // Its own color comes back too, and a gray has lost its hue by then.
    if (chosen !== opaque(color)) setHsv(hexToHsv(opaque(color)));
  }
  const { look, keep, onKeyUp } = useLookedFor(change, isClosing);
  const show = (next: HsvColor) => {
    if (isClosing) return;
    setHsv(next);
    look(hsvToHex(next.h, next.s, next.v) + color.slice(7));
  };
  return (
    <div onKeyUp={onKeyUp}>
      <ColorSaturationValuePlane
        label={gt`Color`}
        value={hsv}
        onChange={show}
        onInteractionEnd={keep}
        variant="edge"
      />
      <div className="px-3 pt-3">
        <ColorHueSlider
          label={gt`Hue`}
          value={hsv.h}
          onChange={(h) => show({ ...hsv, h })}
          onInteractionEnd={keep}
        />
      </div>
    </div>
  );
}
