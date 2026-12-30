import { useFormattingLocale } from "~/i18n/I18nProvider";

import type { DesignSize } from "./designView";

/** Writes a length as `1440`, and a size as `1440 × 900`. */
export function useDesignSize() {
  const locale = useFormattingLocale();
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const length = (value: number) => format.format(value);
  return {
    length,
    size: ({ width, height }: DesignSize) => `${length(width)} × ${length(height)}`,
  };
}
