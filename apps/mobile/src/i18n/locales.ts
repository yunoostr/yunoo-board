import { SYSTEM_LANGUAGE } from "@yunoo/client-runtime/locales";
import gtConfig from "../../gt.config.json";

export const DEFAULT_LOCALE = gtConfig.defaultLocale;
export const SUPPORTED_LOCALES: ReadonlyArray<string> = [DEFAULT_LOCALE, ...gtConfig.locales];

/** No saved choice follows the device language. */
export function savedLanguage(language: string | undefined): string {
  return language ?? SYSTEM_LANGUAGE;
}
