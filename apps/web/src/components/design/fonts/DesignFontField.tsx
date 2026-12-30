import type { DesignProps } from "@yunoo/contracts";
import { DESIGN_FONTS } from "@yunoo/shared/designFonts";
import { useGT } from "gt-react";
import { use, useRef, useState } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";

import { textOf } from "../designText";
import { DesignSelect } from "../style/DesignStyleParts";
import { useDesignFonts } from "../useDesignFonts";
import { isFontUnread, isImported, loadDesignFont, type TextFont } from "./designFonts";
import { type FontUse, fontUses } from "./fontsOfText";
import { ImportFontDialog } from "./ImportFontDialog";
import { importedState } from "./importedFonts";
import { DesignFontFilesContext } from "./useDesignFontFiles";

/** The choice that brings one in. No font has it for a name. */
const IMPORT = "\0import";
const valueOf = ({ name, font }: FontUse) => font?.face ?? name;

/** The names of those that are not there, and of those that did not come in. */
function troubles(uses: ReadonlyArray<FontUse>, _asOf: number) {
  const absent: Array<string> = [];
  const unread: Array<string> = [];
  for (const { name, font } of uses) {
    const state = font && isImported(font) ? importedState(font.asset) : undefined;
    if (font === undefined || state === "missing") absent.push(name);
    else if (state === "unread" || isFontUnread(font)) unread.push(name);
  }
  return { absent, unread };
}

/**
 * The font of a whole text. The list is in the panel's own letters: showing each font would read all
 * their files.
 */
export function DesignFontField({
  props,
  disabled,
  onFont,
}: {
  readonly props: DesignProps;
  readonly disabled: boolean;
  /** Returns false when the text is gone, or can no longer be changed. */
  readonly onFont: (font: TextFont) => boolean;
}) {
  const gt = useGT();
  const files = use(DesignFontFilesContext);
  /** Chosen, and on its way. */
  const [coming, setComing] = useState<TextFont | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const uses = fontUses(props);
  const { absent, unread } = troubles(uses, useDesignFonts());
  const used = uses.flatMap(({ font }) => font ?? []);
  const known: ReadonlyArray<TextFont> = [...DESIGN_FONTS, ...(files?.imported ?? []), ...used];
  const fonts = [...new Map(known.map((font) => [font.face, font])).values()];
  const choices = [
    ...uses.flatMap(({ name, font }) => (font === undefined ? [{ value: name, label: name }] : [])),
    ...fonts.map(({ face, name }) => ({ value: face, label: name })),
    ...(files === null || files.add === null ? [] : [{ value: IMPORT, label: gt`Import a font…` }]),
  ];

  const wanted = useRef<TextFont | null>(null);
  /** It may end after this panel is gone, with the page or the text it was for. */
  const set = (font: TextFont, fileName?: string) => {
    if (onFont(font)) return;
    const name = fileName ?? font.name;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`“${{ name }}” was not added`,
        description: gt`The text it was for was deleted, or can no longer be changed. Add the font again.`,
      }),
    );
  };
  const choose = async (value: string) => {
    if (value === IMPORT) return setIsImporting(true);
    const font = fonts.find(({ face }) => face === value);
    if (font === undefined) return;
    wanted.current = font;
    setComing(font);
    // The size the text then takes is saved with it, so it is measured in that font.
    const isRead = isImported(font)
      ? ((await files?.read(font)) ?? false)
      : await loadDesignFont(font, textOf(props)).then(
          () => true,
          () => false,
        );
    if (wanted.current !== font) return;
    setComing(null);
    if (isRead) return set(font);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`${{ font: font.name }} could not be loaded`,
        description: gt`The text keeps its font. Reload Yunoo, then choose it again.`,
      }),
    );
  };
  return (
    <div className="col-span-2 flex flex-col gap-1.5">
      <DesignSelect
        label={gt`Font`}
        value={coming?.face ?? (uses.length === 1 ? valueOf(uses[0]!) : null)}
        choices={choices}
        disabled={disabled}
        onChoose={(next) => void choose(next)}
      />
      {absent.length === 0 ? null : (
        <p role="status" className="wrap-anywhere text-muted-foreground text-xs">
          {gt`Missing fonts: ${{ names: absent.join(", ") }}. Their text is shown in Inter.`}
        </p>
      )}
      {unread.length === 0 ? null : (
        <p role="status" className="wrap-anywhere text-muted-foreground text-xs">
          {gt`Fonts that could not be loaded: ${{ names: unread.join(", ") }}. Their text may be shown in Inter until you reload Yunoo.`}
        </p>
      )}
      {isImporting && files?.add ? (
        <ImportFontDialog
          onAdd={files.add}
          onAdded={(font, fileName) => {
            setIsImporting(false);
            wanted.current = font;
            setComing(null);
            set(font, fileName);
          }}
          onClose={() => setIsImporting(false)}
        />
      ) : null}
    </div>
  );
}
