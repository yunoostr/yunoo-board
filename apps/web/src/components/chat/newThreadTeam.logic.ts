import type { Bot, BotId } from "@yunoo/contracts";

/** The most places one row of faces holds in the message field's width. */
const ROW_PLACES = 8;

/** The bots a row shows. Past its places, the last one opens the rest and the chosen bot stays in. */
export function teamRow<Entry extends Pick<Bot, "id">>(
  team: ReadonlyArray<Entry>,
  chosenId: BotId | null,
): { readonly shown: ReadonlyArray<Entry>; readonly hasMore: boolean } {
  if (team.length <= ROW_PLACES) return { shown: team, hasMore: false };
  const first = team.slice(0, ROW_PLACES - 1);
  const chosen = team.find((bot) => bot.id === chosenId);
  const shown =
    chosen === undefined || first.includes(chosen) ? first : [...first.slice(0, -1), chosen];
  return { shown, hasMore: true };
}
