import type { Bot, BotId } from "@yunoo/contracts";

/** The most places one row of faces holds in the message field's width. */
const ROW_PLACES = 8;

/**
 * The bots a row shows: those of the open space, and the chosen one. When some are left out, the
 * last place opens them all.
 */
export function teamRow<Entry extends Pick<Bot, "id">>(
  team: ReadonlyArray<Entry>,
  chosenId: BotId | null,
  isHere: (bot: Entry) => boolean,
): { readonly shown: ReadonlyArray<Entry>; readonly hasMore: boolean } {
  const here = team.filter((bot) => isHere(bot) || bot.id === chosenId);
  if (here.length === team.length && team.length <= ROW_PLACES) {
    return { shown: team, hasMore: false };
  }
  const first = here.slice(0, ROW_PLACES - 1);
  const chosen = here.find((bot) => bot.id === chosenId);
  const shown =
    chosen === undefined || first.includes(chosen) ? first : [...first.slice(0, -1), chosen];
  return { shown, hasMore: true };
}
