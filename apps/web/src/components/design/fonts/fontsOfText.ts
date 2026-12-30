/** The fonts a text names, and what choosing one for it changes. */
import type { DesignProps } from "@yunoo/contracts";
import { DEFAULT_DESIGN_FONT, type DesignFont } from "@yunoo/shared/designFonts";

import { type DesignRun, runsOf } from "../designText";

/** The font a part of a text names, or the text for it, or else the default one. */
export const fontNameOf = (props: DesignProps, run?: DesignRun): string => {
  const name = run?.settings.fontFamily ?? props.fontFamily;
  return typeof name === "string" && name.trim() !== "" ? name : DEFAULT_DESIGN_FONT.name;
};

export const fontNamesIn = (props: DesignProps): ReadonlyArray<string> => {
  const runs = runsOf(props);
  return runs.length === 0
    ? [fontNameOf(props)]
    : [...new Set(runs.map((run) => fontNameOf(props, run)))];
};

/** Writes the whole text with a font. A weight that font does not have becomes the nearest it has. */
export function fontPatch(
  props: DesignProps,
  { name, lightest, heaviest }: DesignFont,
): DesignProps {
  const weightPatch = (settings: DesignProps): DesignProps => {
    const { fontWeight } = settings;
    if (typeof fontWeight !== "number") return {};
    const nearest = Math.min(heaviest, Math.max(lightest, fontWeight));
    return nearest === fontWeight ? {} : { fontWeight: nearest };
  };
  const runs = runsOf(props).flatMap(({ id, settings }) => {
    const patch = {
      ...("fontFamily" in settings && { fontFamily: null }),
      ...weightPatch(settings),
    };
    return Object.keys(patch).length === 0 ? [] : [[id, patch] as const];
  });
  return {
    fontFamily: name === DEFAULT_DESIGN_FONT.name ? null : name,
    ...weightPatch(props),
    ...(runs.length > 0 && { runs: Object.fromEntries(runs) }),
  };
}
