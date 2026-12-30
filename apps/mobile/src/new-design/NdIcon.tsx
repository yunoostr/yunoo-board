import {
  type AppSymbolName,
  SymbolView as LineSymbolView,
} from "../components/ui/AppSymbol.android";
import { ND } from "./metrics";

/** A line icon, the same on both platforms: system symbols are heavier than the design's. */
export function NdIcon(props: {
  readonly name: AppSymbolName;
  readonly size?: number;
  /** An `accent-…` class. */
  readonly tintColorClassName?: string;
}) {
  const { name, size = ND.icon, tintColorClassName = "accent-nd-text" } = props;
  return (
    <LineSymbolView
      name={name}
      size={size}
      // Tabler scales the stroke with the icon; this keeps one thickness at every size.
      strokeWidth={(ND.iconStroke * 24) / size}
      tintColorClassName={tintColorClassName}
    />
  );
}
