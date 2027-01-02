// `code` is Astro's locale code and the BCP 47 tag for `<html lang>` and hreflang. `path` is the URL
// segment. English lives at the root. `flag` is the inside of a 60 by 40 SVG: Windows has no flag emoji.
export const LOCALES = [
  {
    code: "en",
    path: "",
    name: "English",
    flag: '<path fill="#012169" d="M0 0h60v40H0z"/><path stroke="#fff" stroke-width="8" d="m0 0 60 40M60 0 0 40"/><path fill="#c8102e" d="m0 0 30 20v3.2L0 3.2zM60 40 30 20v-3.2l30 20zM60 0 30 20v-3.2L55.2 0zM0 40l30-20v3.2L4.8 40z"/><path stroke="#fff" stroke-width="13.4" d="M30 0v40M0 20h60"/><path stroke="#c8102e" stroke-width="8" d="M30 0v40M0 20h60"/>',
  },
  {
    code: "fr",
    path: "fr",
    name: "Français",
    flag: '<path fill="#fff" d="M0 0h60v40H0z"/><path fill="#000091" d="M0 0h20v40H0z"/><path fill="#e1000f" d="M40 0h20v40H40z"/>',
  },
] as const;

export type Locale = (typeof LOCALES)[number]["code"];

export const DEFAULT_LOCALE: Locale = "en";

/** Pages that exist in every locale. The 404 stays English-only. */
export const LOCALIZED_PATHS = ["/", "/download", "/privacy", "/support"] as const;

export type LocalizedPath = (typeof LOCALIZED_PATHS)[number];

export const isLocalizedPath = (path: string): path is LocalizedPath =>
  (LOCALIZED_PATHS as ReadonlyArray<string>).includes(path);

export const localeInfo = (locale: Locale) => LOCALES.find((entry) => entry.code === locale)!;

export const localizedHref = (locale: Locale, path: LocalizedPath): string => {
  const prefix = localeInfo(locale).path;
  if (!prefix) return path;
  return path === "/" ? `/${prefix}` : `/${prefix}${path}`;
};

/** `getStaticPaths` entries for a `[...locale]` route: English at the root, the rest prefixed. */
export const localeStaticPaths = () =>
  LOCALES.map((entry) => ({
    params: { locale: entry.path || undefined },
    props: { locale: entry.code as Locale },
  }));

/** Splits `"On ARM? {deb} or {appimage}."` so callers can render each `{key}` as markup. */
export const templateParts = (template: string): Array<string | { key: string }> =>
  template
    .split(/(\{\w+\})/)
    .filter(Boolean)
    .map((part) => (/^\{\w+\}$/.test(part) ? { key: part.slice(1, -1) } : part));

export const fillTemplate = (template: string, values: Record<string, string>): string =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
