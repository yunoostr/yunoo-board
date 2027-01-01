import type {
  Bot,
  BotId,
  BotSecret,
  BotSecretAccess,
  BotSecretHolder,
  BotSecretUpdateInput,
} from "@yunoo/contracts";

/** What a key's page needs of a bot. */
export type VaultBot = Pick<Bot, "id" | "createdAt" | "settingsNotice">;

/**
 * What was typed and switched over a key as it was. Null for what was not touched: it follows the
 * key when that changed elsewhere, and is left out of what is sent.
 */
export interface KeyEdits {
  readonly name: string | null;
  readonly purpose: string | null;
  readonly all: boolean | null;
  /** The bots switched on or off, one by one. */
  readonly bots: ReadonlyMap<BotId, boolean>;
}

export const NO_EDITS: KeyEdits = { name: null, purpose: null, all: null, bots: new Map() };

type Key = Pick<BotSecret, "name" | "description" | "access">;
export const NEW_KEY: Key = { name: "", description: "", access: { type: "none" } };

/** Whether an access names this very bot, and not one that had its id before. */
const holds = (holder: BotSecretHolder, bot: VaultBot) =>
  holder.id === bot.id &&
  // A bot whose settings cannot be read has no sure date: the server goes by its id, too.
  (bot.settingsNotice !== undefined || holder.since === bot.createdAt);

/** The bots the key goes to one by one: those it had and keeps, then those switched on. */
export function chosenHolders(
  key: Key,
  edits: KeyEdits,
  bots: ReadonlyArray<VaultBot>,
): ReadonlyArray<BotSecretHolder> {
  const had = key.access.type === "some" ? key.access.bots : [];
  return [
    ...had.filter(({ id }) => edits.bots.get(id) !== false),
    ...bots.flatMap((bot) =>
      edits.bots.get(bot.id) === true && !had.some((holder) => holds(holder, bot))
        ? [{ id: bot.id, since: bot.createdAt }]
        : [],
    ),
  ];
}

export const isForAll = (key: Key, edits: KeyEdits) => edits.all ?? key.access.type === "all";

/** How many characters went in at once between two texts of a field: it does not tell of a paste. */
export function insertedLength(before: string, after: string): number {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < shorter - start && before.at(-1 - end) === after.at(-1 - end)) end += 1;
  return after.length - start - end;
}

/** Whether the end of the text a field had can still be at the end of its text, after a paste. */
export const mayKeepEnd = (before: string, after: string) =>
  Array.from(before).some(
    (_, cursor) =>
      after.startsWith(before.slice(0, cursor)) && after.endsWith(before.slice(cursor)),
  );

/**
 * Whether a value is a key file whose line breaks are gone: a field of one line drops them from a
 * pasted text. Written as `\n`, they are still there.
 */
export const hasLostLines = (value: string) =>
  value.includes("-----BEGIN") && !/\n|\\n/.test(value);

/** Who gets the key once it is saved. */
export function accessAfter(
  key: Key,
  edits: KeyEdits,
  bots: ReadonlyArray<VaultBot>,
): BotSecretAccess {
  if (isForAll(key, edits)) return { type: "all" };
  const chosen = chosenHolders(key, edits, bots);
  return chosen.length === 0 ? { type: "none" } : { type: "some", bots: chosen };
}

const holderKeys = (access: BotSecretAccess) =>
  access.type === "some" ? access.bots.map(({ id, since }) => `${id} ${since}`).sort() : [];
const isSameAccess = (a: BotSecretAccess, b: BotSecretAccess) =>
  a.type === b.type && holderKeys(a).join("\n") === holderKeys(b).join("\n");

export type KeyChanges = Pick<BotSecretUpdateInput, "name" | "description" | "access">;

/** What differs from the key as it was, its value aside. */
export function changesOf(key: Key, edits: KeyEdits, bots: ReadonlyArray<VaultBot>): KeyChanges {
  const name = edits.name?.trim() ?? key.name;
  const description = edits.purpose?.trim() ?? key.description;
  const access = accessAfter(key, edits, bots);
  return {
    ...(name === key.name ? {} : { name }),
    ...(description === key.description ? {} : { description }),
    ...(isSameAccess(access, key.access) ? {} : { access }),
  };
}

/** Of the bots that lose the key under its name, those that no longer get it under any. */
export const withoutAccess = (access: BotSecretAccess, removing: ReadonlyArray<BotId>) =>
  access.type === "all"
    ? []
    : removing.filter(
        (id) => access.type === "none" || !access.bots.some((holder) => holder.id === id),
      );
