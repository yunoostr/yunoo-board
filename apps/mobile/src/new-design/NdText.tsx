import type { TextStyle } from "react-native";

import { AppText, type AppTextProps } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../lib/cn";
import { DEFAULT_BASE_FONT_SIZE } from "../lib/appearancePreferences";
import { ND_TEXT, type NewDesignTextRole } from "./metrics";

/** The size of a text role, at the size chosen in Appearance. For `NdText`, and for a text field. */
export function useNewDesignTextStyle(
  role: NewDesignTextRole,
): Pick<TextStyle, "fontSize" | "lineHeight" | "letterSpacing"> {
  const scale = useAppearancePreferences().appearance.baseFontSize / DEFAULT_BASE_FONT_SIZE;
  const { size, line, tracking } = ND_TEXT[role];
  const fontSize = Math.round(size * scale);
  return {
    fontSize,
    lineHeight: Math.round(line * scale),
    letterSpacing: Number((fontSize * tracking).toFixed(2)),
  };
}

// The bundled font has no 600, so a semibold text takes its bold file; the system font has one.
const WEIGHT = {
  regular: "font-sans",
  medium: "font-yunoo-medium",
  semibold: "font-yunoo-bold font-semibold",
  bold: "font-yunoo-bold",
} as const;

export type NdTextProps = Omit<AppTextProps, "textRole"> & {
  readonly size?: NewDesignTextRole;
  readonly weight?: keyof typeof WEIGHT;
};

export function NdText({ size = "body", weight, className, style, ...props }: NdTextProps) {
  const textStyle = useNewDesignTextStyle(size);
  return (
    <AppText
      {...props}
      className={cn("text-nd-text", WEIGHT[weight ?? ND_TEXT[size].weight], className)}
      style={[textStyle, style]}
    />
  );
}
