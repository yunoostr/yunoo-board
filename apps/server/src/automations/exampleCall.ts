// What a call kept as an example holds of the key that signs calls, and how it is withheld.
import { AutomationCall, type AutomationGraph, WITHHELD } from "@yunoo/contracts";
import { secretPieces } from "@yunoo/shared/heldSecrets";
import { secretMask } from "@yunoo/shared/secretMask";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as KnownSecrets from "../secrets/KnownSecrets.ts";

const CallText = Schema.fromJsonString(AutomationCall);
const decodeCall = Schema.decodeOption(CallText);
const encodeCall = Schema.encodeEffect(CallText);

/** `json`, a call as it is stored, without `key` however the call writes it. */
export const withoutKey = Effect.fn("exampleCall.withoutKey")(function* (
  json: string,
  key: string,
) {
  const mask = KnownSecrets.maskOf(secretMask([key, ...secretPieces([key])]));
  const call = decodeCall(json);
  if (Option.isNone(call)) return mask.text(json);
  const { query, headers, body } = call.value;
  return yield* encodeCall({
    ...call.value,
    ...mask.json({ query, headers, body }),
  }).pipe(Effect.orDie);
});

const SECRET_WORDS: ReadonlySet<string> = new Set(
  "apikey authorization hmac jwt passphrase password secret sig sign signature signingkey token".split(
    " ",
  ),
);
/** Before `key`, what tells a credential from the key of an issue or a project. */
const KEY_WORDS: ReadonlySet<string> = new Set(
  "access api auth hook private secret shared signing verification webhook".split(" "),
);

/** Whether a field of this name usually carries a key or a signature. */
const carriesKey = (name: string) => {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => !/^(?:v?\d+)?$/.test(word));
  const last = words.at(-1) ?? "";
  return SECRET_WORDS.has(last) || (last === "key" && KEY_WORDS.has(words.at(-2) ?? ""));
};

const withoutKeyFields = (value: Schema.Json): Schema.Json => {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map(withoutKeyFields);
  return Object.fromEntries(
    Object.entries(value).map(([name, each]) => [
      name,
      typeof each === "string" && each !== "" && carriesKey(name)
        ? WITHHELD
        : withoutKeyFields(each),
    ]),
  );
};

/**
 * `call` as an example shows it and a try runs on it. A key replaced before the example forgot it
 * is no longer known here: only the names of the fields tell where one can be.
 */
export const exampleOf = (
  call: AutomationCall,
  trigger: AutomationGraph["trigger"],
): AutomationCall => {
  const signed = trigger?.type === "webhook" ? trigger.signature?.header.toLowerCase() : undefined;
  return {
    ...call,
    query: Object.fromEntries(
      Object.entries(call.query).map(([name, value]) => [
        name,
        value !== "" && (carriesKey(name) || /^key$/i.test(name)) ? WITHHELD : value,
      ]),
    ),
    headers: Object.fromEntries(
      Object.entries(call.headers).filter(([name]) => name !== signed && !carriesKey(name)),
    ),
    body: withoutKeyFields(call.body),
  };
};
