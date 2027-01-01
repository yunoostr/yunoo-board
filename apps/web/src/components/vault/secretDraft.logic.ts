import { botSecretHolders, variableNameOf } from "@yunoo/client-runtime/state/bot-secrets";
import type {
  Bot,
  BotId,
  BotSecret,
  BotSecretAccess,
  BotSecretUpdateInput,
} from "@yunoo/contracts";
import * as Redacted from "effect/Redacted";

/**
 * What the person changed in the form. The rest comes from the key itself, so a change made
 * elsewhere shows while the form is open and is never undone by saving it.
 */
export interface SecretDraft {
  readonly name?: string;
  readonly description?: string;
  /** As the field holds it, see `fieldValueOf`. Empty keeps the saved one. */
  readonly value: string;
  readonly scope?: "all" | "some";
  readonly picked: ReadonlyMap<BotId, boolean>;
}

export const EMPTY_SECRET_DRAFT: SecretDraft = { value: "", picked: new Map() };

// A field on one line drops line breaks, which a private key needs. This character stands for one.
const LINE_BREAK = "\uE000";

/** Pasted text as the value's field holds it, without the line break a copy often ends with. */
export const fieldValueOf = (pasted: string) =>
  pasted.replace(/\r\n?/g, "\n").replace(/\n+$/, "").replaceAll("\n", LINE_BREAK);

export const typedValueOf = (fieldValue: string) => fieldValue.replaceAll(LINE_BREAK, "\n");

/** "All bots", "Some bots", or null while neither is chosen for a new key. */
export function draftScope(draft: SecretDraft, secret: BotSecret | null): "all" | "some" | null {
  if (draft.scope !== undefined) return draft.scope;
  if (secret === null) return null;
  return secret.access.type === "all" ? "all" : "some";
}

const holdersOf = (secret: BotSecret | null) =>
  secret === null ? [] : botSecretHolders(secret.access);

export const isPicked = (draft: SecretDraft, secret: BotSecret | null, botId: BotId): boolean =>
  draft.picked.get(botId) ?? holdersOf(secret).some((holder) => holder.id === botId);

/**
 * Who gets the key once the draft is saved. A bot that has it already stays as the key names it,
 * even one the server cannot read and so does not list.
 */
export function draftAccess(
  draft: SecretDraft,
  secret: BotSecret | null,
  bots: ReadonlyArray<Pick<Bot, "id" | "createdAt">>,
): BotSecretAccess | null {
  const scope = draftScope(draft, secret);
  if (scope === null) return null;
  if (scope === "all") return { type: "all" };
  const holders = holdersOf(secret);
  const chosen = [
    ...holders.filter((holder) => isPicked(draft, secret, holder.id)),
    ...bots
      .filter(
        (bot) => draft.picked.get(bot.id) === true && !holders.some(({ id }) => id === bot.id),
      )
      .map((bot) => ({ id: bot.id, since: bot.createdAt })),
  ];
  return chosen.length === 0 ? { type: "none" } : { type: "some", bots: chosen };
}

export const accessGives = (access: BotSecretAccess, botId: BotId): boolean =>
  access.type === "all" || botSecretHolders(access).some((holder) => holder.id === botId);

function isSameAccess(a: BotSecretAccess, b: BotSecretAccess): boolean {
  const left = botSecretHolders(a);
  const right = botSecretHolders(b);
  return (
    a.type === b.type &&
    left.length === right.length &&
    left.every((holder) => right.some((other) => other.id === holder.id))
  );
}

type SecretChanges = Omit<BotSecretUpdateInput, "id" | "version" | "confirmedRemoving">;

/** What saving the draft changes of the key; null when nothing does. */
export function draftChanges(
  draft: SecretDraft,
  secret: BotSecret,
  bots: ReadonlyArray<Pick<Bot, "id" | "createdAt">>,
): SecretChanges | null {
  const name = draft.name === undefined ? secret.name : variableNameOf(draft.name.trim());
  const description = (draft.description ?? secret.description).trim();
  const access = draftAccess(draft, secret, bots);
  const changes: SecretChanges = {
    ...(name === secret.name ? {} : { name }),
    ...(description === secret.description ? {} : { description }),
    ...(draft.value === "" ? {} : { value: Redacted.make(typedValueOf(draft.value)) }),
    ...(access === null || isSameAccess(access, secret.access) ? {} : { access }),
  };
  return Object.keys(changes).length === 0 ? null : changes;
}
