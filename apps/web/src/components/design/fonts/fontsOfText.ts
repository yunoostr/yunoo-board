/** The fonts a text names, and what choosing one for it changes. */
import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { DEFAULT_DESIGN_FONT } from "@yunoo/shared/designFonts";

import { type DesignRun, runsOf } from "../designText";
import { fontSaid, type ImportedFont, isImported, type TextFont } from "./designFonts";

export interface FontUse {
  readonly name: string;
  /** Undefined for one that is not there. */
  readonly font: TextFont | undefined;
}

/** The font a part of a text names, or the text for it, or else the default one. */
export const fontUse = (props: DesignProps, run?: DesignRun): FontUse => {
  const said = typeof run?.settings.fontFamily === "string" ? run.settings : props;
  const font = fontSaid(said);
  return { name: font?.name ?? String(said.fontFamily), font };
};

/** Each font once. */
export const fontUses = (props: DesignProps): ReadonlyArray<FontUse> => {
  const runs = runsOf(props);
  const uses = runs.length === 0 ? [fontUse(props)] : runs.map((run) => fontUse(props, run));
  return [...new Map(uses.map((use) => [use.font?.face ?? use.name, use])).values()];
};

/** The imported fonts that texts and text styles of a file are written with, by name. */
export function importedFontsOf(elements: Iterable<DesignElement>): ReadonlyArray<ImportedFont> {
  const found = new Map<string, ImportedFont>();
  for (const { type, props } of elements) {
    if (type !== "text" && type !== "text-style") continue;
    for (const { font } of fontUses(props)) {
      if (font !== undefined && isImported(font)) found.set(font.asset, font);
    }
  }
  return [...found.values()].sort((one, other) => one.name.localeCompare(other.name));
}

export const nearestWeight = ({ lightest, heaviest }: TextFont, weight: number) =>
  Math.min(heaviest, Math.max(lightest, weight));

/** Writes the whole text with a font. A weight that font does not have becomes the nearest it has. */
export function fontPatch(props: DesignProps, font: TextFont): DesignProps {
  const { name, asset, lightest, heaviest } = font;
  const weightPatch = (settings: DesignProps): DesignProps => {
    const { fontWeight } = settings;
    if (typeof fontWeight !== "number") return {};
    const nearest = nearestWeight(font, fontWeight);
    return nearest === fontWeight ? {} : { fontWeight: nearest };
  };
  const runs = runsOf(props).flatMap(({ id, settings }) => {
    const patch = {
      ...(("fontFamily" in settings || "fontFile" in settings) && {
        fontFamily: null,
        fontFile: null,
      }),
      ...weightPatch(settings),
    };
    return Object.keys(patch).length === 0 ? [] : [[id, patch] as const];
  });
  return {
    fontFamily: font.face === DEFAULT_DESIGN_FONT.face ? null : name,
    // Even where there is none: another window or a bot may be giving the text one.
    fontFile: asset === undefined ? null : { asset, lightest, heaviest },
    ...weightPatch(props),
    ...(runs.length > 0 && { runs: Object.fromEntries(runs) }),
  };
}
