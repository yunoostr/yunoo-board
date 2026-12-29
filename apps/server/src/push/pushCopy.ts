import type { PushLocale } from "@yunoo/contracts";
import { mFallback, type M, type Msg } from "gt-i18n";

// Which sentence an item gets stays in `inboxAskText`; this only holds its French text, keyed by
// the English message with `{name}` for each value.
export const FR: Record<string, string> = {
  "a bot": "un bot",
  "Let {bot} run this command?": "Laisser {bot} lancer cette commande ?",
  "Let {bot} use {app}?": "Laisser {bot} utiliser {app} ?",
  "Approve the plan for {identifier}?": "Approuver le plan de {identifier} ?",
  "Plan {identifier} again?": "Relancer le plan de {identifier} ?",
  "Merge PR #{number}?": "Merger la PR #{number} ?",
  "Can {to} read the message sent by {from}?": "{to} peut lire le message envoyé par {from} ?",
};

const keyOf = (message: string | Msg) => {
  if (typeof message === "string") return message;
  const tree = typeof message.tree === "string" ? [message.tree] : message.tree;
  return tree
    .map((part) => (typeof part === "string" ? part : Array.isArray(part) ? `{${part[0]}}` : "{?}"))
    .join("");
};

const frenchResolver = ((
  message: string | Msg | null | undefined,
  values?: Record<string, unknown>,
) => {
  const english = mFallback(message, values);
  if (message === null || message === undefined) return english;
  const text = FR[keyOf(message)];
  const given = typeof message === "string" ? values : message.values;
  return text === undefined
    ? english
    : text.replace(/\{(\w+)\}/g, (_, name: string) => String(given?.[name]));
}) as M;

export const resolverFor = (locale: PushLocale): M =>
  locale === "fr" ? frenchResolver : mFallback;
