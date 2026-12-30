import { Image, type ColorValue } from "react-native";

import { SymbolView as SystemSymbolView } from "../../components/ui/AppSymbol";
import {
  isAppSymbolName,
  SymbolView as LineSymbolView,
} from "../../components/ui/AppSymbol.android";
import type { FrameHeaderIcon } from "./header-items";
import { lineStroke } from "./line-stroke";

/** A header icon in the new design's line style, on both platforms. */
export function FrameIcon(props: {
  readonly icon: FrameHeaderIcon;
  readonly size: number;
  readonly tintColor?: ColorValue;
  readonly tintColorClassName?: string;
}) {
  const { icon, size } = props;
  const tint = props.tintColor
    ? { tintColor: props.tintColor }
    : { tintColorClassName: props.tintColorClassName ?? "accent-nd-text" };
  if (icon.type === "image") {
    return (
      <Image
        source={icon.source}
        style={{ width: size, height: size }}
        resizeMode="contain"
        {...(icon.tinted ? tint : undefined)}
      />
    );
  }
  const name = typeof icon.name === "string" ? icon.name : icon.name.ios;
  // A symbol without a line icon of its own keeps the system's drawing.
  return isAppSymbolName(name) || typeof icon.name !== "string" ? (
    <LineSymbolView name={icon.name} size={size} strokeWidth={lineStroke(size)} {...tint} />
  ) : (
    <SystemSymbolView name={icon.name} size={size} {...tint} />
  );
}
