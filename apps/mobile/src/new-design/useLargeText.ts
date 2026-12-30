import { useWindowDimensions } from "react-native";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { DEFAULT_BASE_FONT_SIZE } from "../lib/appearancePreferences";

/** From here on, two texts side by side no longer fit a phone: they go one above the other. */
const LARGE_TEXT_SCALE = 1.35;

/** Whether text is shown much larger than designed, by the system's setting and Appearance's. */
export function useLargeText(): boolean {
  const { fontScale } = useWindowDimensions();
  const { baseFontSize } = useAppearancePreferences().appearance;
  return (fontScale * baseFontSize) / DEFAULT_BASE_FONT_SIZE >= LARGE_TEXT_SCALE;
}
