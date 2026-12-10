export const BOT_DETAIL_PREFIX = "/settings/bots/";

/** The bot a `/settings/bots/<id>` page edits, or null on any other page, the list included. */
export function settingsBotIdFromPath(pathname: string): string | null {
  const id = pathname.startsWith(BOT_DETAIL_PREFIX)
    ? pathname.slice(BOT_DETAIL_PREFIX.length).replace(/\/+$/, "")
    : "";
  return id === "" ? null : decodeURIComponent(id);
}
