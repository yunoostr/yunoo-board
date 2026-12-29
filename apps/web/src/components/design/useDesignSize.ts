import { useFormattingLocale } from "~/i18n/I18nProvider";

import type { DesignSize } from "./designView";

/** Writes a size as `1440 × 900`. */
export function useDesignSize() {
  const locale = useFormattingLocale();
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  return ({ width, height }: DesignSize) => `${format.format(width)} × ${format.format(height)}`;
}
