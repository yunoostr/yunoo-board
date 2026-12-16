export const BOT_DETAIL_PREFIX = "/settings/bots/";

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * The bot a `/settings/bots/<environmentId>/<botId>` page edits, or null on any other page, the
 * list included. The old `/settings/bots/<botId>` address has no environment.
 */
export function settingsBotFromPath(
  pathname: string,
): { readonly environmentId: string | null; readonly botId: string } | null {
  if (!pathname.startsWith(BOT_DETAIL_PREFIX)) return null;
  const segments = pathname
    .slice(BOT_DETAIL_PREFIX.length)
    .replace(/\/+$/, "")
    .split("/")
    .map(decode);
  if (segments.some((segment) => segment === "")) return null;
  const [first, second] = segments;
  if (first === undefined) return null;
  return second === undefined
    ? { environmentId: null, botId: first }
    : { environmentId: first, botId: second };
}

/** The Bots list, whether or not the address ends with a slash. */
export function isSettingsBotsList(pathname: string): boolean {
  return pathname.replace(/\/+$/, "") === "/settings/bots";
}
