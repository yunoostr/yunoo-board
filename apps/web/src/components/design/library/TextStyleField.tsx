import type { DesignElement, DesignOperation, DesignProps } from "@yunoo/contracts";
import { textStyleSettings } from "@yunoo/shared/designLibrary";
import { useGT } from "gt-react";
import { use } from "react";

import { DesignSelect } from "../style/DesignStyleParts";
import {
  DesignLibraryContext,
  savedIn,
  savedName,
  styleOfText,
  textStylePatch,
} from "./designLibrary";

/** Values of the choices that are no style. No element has them for an id. */
const NONE = "\0none";
const SAVE = "\0save";

/** The saved style that a text follows, or the way to save how it is written. */
export function TextStyleField({
  props,
  disabled,
  onSet,
}: {
  readonly props: DesignProps;
  readonly disabled: boolean;
  readonly onSet: (props: DesignProps, also?: ReadonlyArray<DesignOperation>) => void;
}) {
  const gt = useGT();
  const library = use(DesignLibraryContext);
  if (library === null) return null;
  const { styles } = library;
  const followed = savedIn(styles, props.textStyle);
  const nameOf = (style: DesignElement) => savedName(style) ?? gt`Untitled`;
  const choose = (value: string) => {
    if (value === NONE) return onSet({ ...textStyleSettings(props), textStyle: null });
    if (value === SAVE) {
      const name = gt`Style ${{ number: styles.length + 1 }}`;
      const settings = styleOfText(props);
      const { id, operations } = library.make("text-style", { name, ...settings });
      return onSet(textStylePatch(props, { id, props: settings }), operations);
    }
    const style = savedIn(styles, value);
    if (style !== undefined) onSet(textStylePatch(props, style));
  };
  return (
    <div className="col-span-2">
      <DesignSelect
        label={gt`Text style`}
        value={followed?.id ?? NONE}
        choices={[
          { value: NONE, label: gt`No saved style` },
          ...styles.map((style) => ({ value: String(style.id), label: nameOf(style) })),
          ...(followed === undefined ? [{ value: SAVE, label: gt`Save as a style` }] : []),
        ]}
        disabled={disabled}
        onChoose={choose}
      />
    </div>
  );
}
