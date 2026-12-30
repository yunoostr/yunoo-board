import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { msg, type Msg, useGT, useMessages } from "gt-react";

import { blendOf, DESIGN_BLENDS, type DesignBlend } from "../designPaint";
import { DesignOpacityField, DesignSelect } from "./DesignStyleParts";

const LABELS = {
  normal: msg({ context: "how colors mix" })`Normal`,
  multiply: msg({ context: "how colors mix" })`Multiply`,
  screen: msg({ context: "how colors mix" })`Screen`,
  overlay: msg({ context: "how colors mix" })`Overlay`,
  darken: msg({ context: "how colors mix" })`Darken`,
  lighten: msg({ context: "how colors mix" })`Lighten`,
  "color-dodge": msg({ context: "how colors mix" })`Color dodge`,
  "color-burn": msg({ context: "how colors mix" })`Color burn`,
  "hard-light": msg({ context: "how colors mix" })`Hard light`,
  "soft-light": msg({ context: "how colors mix" })`Soft light`,
  difference: msg({ context: "how colors mix" })`Difference`,
  exclusion: msg({ context: "how colors mix" })`Exclusion`,
  hue: msg({ context: "how colors mix" })`Hue`,
  saturation: msg({ context: "how colors mix" })`Saturation`,
  color: msg({ context: "how colors mix" })`Color`,
  luminosity: msg({ context: "how colors mix" })`Luminosity`,
} satisfies Record<DesignBlend, string | Msg>;

/** How the element as a whole mixes with what is behind it. */
export function DesignLayerFields({
  element: { props },
  disabled,
  onSet,
}: {
  readonly element: DesignElement;
  readonly disabled: boolean;
  readonly onSet: (props: DesignProps) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <div className="grid grid-cols-2 gap-2">
      <DesignOpacityField
        label={gt`Opacity`}
        value={typeof props.opacity === "number" ? props.opacity : 1}
        disabled={disabled}
        onCommit={(opacity) => onSet({ opacity: opacity === 1 ? null : opacity })}
      />
      <DesignSelect
        label={gt`Blend`}
        value={blendOf(props)}
        choices={DESIGN_BLENDS.map((value) => ({ value, label: messages(LABELS[value]) }))}
        disabled={disabled}
        onChoose={(blend) => onSet({ blend: blend === "normal" ? null : blend })}
      />
    </div>
  );
}
