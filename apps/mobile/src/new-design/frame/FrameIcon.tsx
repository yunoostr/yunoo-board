import { Image, type ColorValue } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import type { FrameHeaderIcon } from "./header-items";

/** A header icon in the new design. */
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
  return <SymbolView name={icon.name} size={size} {...tint} />;
}
