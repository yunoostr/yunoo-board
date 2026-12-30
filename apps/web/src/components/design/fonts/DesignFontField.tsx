import type { DesignProps } from "@yunoo/contracts";
import { DESIGN_FONTS, designFontNamed } from "@yunoo/shared/designFonts";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";

import { textOf } from "../designText";
import { DesignSelect } from "../style/DesignStyleParts";
import { isFontUnread, loadDesignFont } from "./designFonts";
import { fontNamesIn, fontPatch } from "./fontsOfText";

/**
 * The font of a whole text. The list is in the panel's own letters: showing each font would read all
 * their files.
 */
export function DesignFontField({
  props,
  disabled,
  onSet,
}: {
  readonly props: DesignProps;
  readonly disabled: boolean;
  readonly onSet: (props: DesignProps) => void;
}) {
  const gt = useGT();
  /** Chosen, and on its way. */
  const [coming, setComing] = useState<string | null>(null);
  const latest = useRef({ props, onSet });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a font comes in later: the text may have changed by then
  useEffect(() => {
    latest.current = { props, onSet };
  });
  const names = fontNamesIn(props).map((name) => designFontNamed(name)?.name ?? name);
  const [name = null, ...others] = new Set(names);
  const absent = names.filter((each) => designFontNamed(each) === undefined);
  const unread = names.filter((each) => {
    const font = designFontNamed(each);
    return font !== undefined && isFontUnread(font);
  });
  const choices = [...absent, ...DESIGN_FONTS.map((font) => font.name)].map((value) => ({
    value,
    label: value,
  }));

  const wanted = useRef<string | null>(null);
  const choose = async (next: string) => {
    const font = designFontNamed(next);
    if (font === undefined) return;
    wanted.current = next;
    setComing(next);
    // The size the text then takes is saved with it, so it is measured in that font.
    const isRead = await loadDesignFont(font, textOf(props)).then(
      () => true,
      () => false,
    );
    if (wanted.current !== next) return;
    setComing(null);
    if (isRead) {
      latest.current.onSet(fontPatch(latest.current.props, font));
      return;
    }
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`${{ font: next }} could not be loaded`,
        description: gt`The text keeps its font. Check your connection, then choose it again.`,
      }),
    );
  };
  return (
    <div className="col-span-2 flex flex-col gap-1.5">
      <DesignSelect
        label={gt`Font`}
        value={coming ?? (others.length > 0 ? null : name)}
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
    </div>
  );
}
