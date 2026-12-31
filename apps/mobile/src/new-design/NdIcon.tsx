import { type AppSymbolName, SymbolView } from "../components/ui/AppSymbol";
import { ND } from "./metrics";

/** An icon in the new design's size and color. */
export function NdIcon(props: {
  readonly name: AppSymbolName;
  readonly size?: number;
  /** An `accent-…` class. */
  readonly tintColorClassName?: string;
}) {
  const { name, size = ND.icon, tintColorClassName = "accent-nd-text" } = props;
  return <SymbolView name={name} size={size} tintColorClassName={tintColorClassName} />;
}
