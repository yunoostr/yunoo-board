import { readPastedName, variableNameOf } from "@yunoo/client-runtime/state/bot-secrets";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  BOT_SECRET_VALUE_MAX_CHARS,
  BOT_SECRET_VALUE_MIN_CHARS,
  type Bot,
  type BotId,
  type BotSecret,
  type BotSecretEffects,
  type BotSecretId,
  BotSecretUpdateError,
  EnvironmentAuthorizationError,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { useConjunction } from "../../features/automations/automationText";
import { botSecretsEnvironment } from "../../state/botSecrets";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  accessAfter,
  changesOf,
  hasLostLines,
  insertedLength,
  type KeyEdits,
  NEW_KEY,
  NO_EDITS,
  type VaultBot,
  withoutAccess,
} from "./vault.logic";

const isVaultError = Schema.is(BotSecretUpdateError);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);

const NAME_MAX_CHARS = 128;
/** How many bots a question names in its title; past that it counts them. */
const NAMED_MAX = 3;

export type KeyField = "name" | "value" | "purpose";

/** What the server refused, under the field it is about. */
export interface KeyProblem {
  readonly field: "name" | "value";
  readonly text: string;
  /** The key that already has the name. */
  readonly takenBy?: BotSecretId;
}

const reachesBots = (effects: BotSecretEffects) =>
  effects.added.length + effects.replaced.length + effects.removed.length > 0;

const ask = (request: Omit<Dialog.ConfirmDialogRequest, "onConfirm" | "onCancel">) =>
  new Promise<boolean>((resolve) =>
    Dialog.confirm({
      ...request,
      destructive: true,
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
    }),
  );

/**
 * A key being written, a new one or one there is, and what the server makes of it. Each change
 * ends with what to say of it, or null when nothing was saved.
 */
export function useKeyForm(props: {
  readonly environmentId: EnvironmentId;
  /** The key as the page opened, null for a new one. */
  readonly opened: BotSecret | null;
  /** The key as the server has it now; null while it says nothing of it. */
  readonly live: BotSecret | null;
  readonly bots: ReadonlyArray<VaultBot & Pick<Bot, "name">>;
  readonly onProblem: (field: KeyProblem["field"]) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const conjunction = useConjunction();
  const { bots, environmentId, live } = props;
  const create = useAtomCommand(botSecretsEnvironment.create, { reportFailure: false });
  const update = useAtomCommand(botSecretsEnvironment.update, { reportFailure: false });
  const remove = useAtomCommand(botSecretsEnvironment.remove, { reportFailure: false });
  const [secret, setSecret] = useState(props.opened);
  // From the first thing typed, the key stays as the person saw it: its version tells the server
  // when it changed since. Once told so, the page follows the key again, under what was typed.
  const [isFollowing, setIsFollowing] = useState(true);
  const [edits, setEdits] = useState(NO_EDITS);
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState<KeyProblem | null>(null);
  const [busy, setBusy] = useState(false);
  // Two touches can arrive before the render that disables the button.
  const running = useRef(false);
  if (secret !== null && live !== null && isFollowing && live !== secret) setSecret(live);

  const base = secret ?? NEW_KEY;
  const name = edits.name ?? base.name;
  const changes = changesOf(base, edits, bots);
  const isDirty = value !== "" || Object.keys(changes).length > 0;
  const nameOf = (id: BotId) => bots.find((bot) => bot.id === id)?.name ?? id;

  const edit = (next: Partial<KeyEdits>) => {
    setIsFollowing(false);
    setProblem(null);
    setEdits((now) => ({ ...now, ...next }));
  };
  const typeValue = (typed: string) => {
    setIsFollowing(false);
    setProblem(null);
    setValue(typed);
  };
  const refuse = (next: KeyProblem) => {
    setProblem(next);
    props.onProblem(next.field);
  };
  const refuseLines = () =>
    refuse({
      field: "value",
      text: gt`This key has several lines, and this field lost them. Add it from a computer.`,
    });
  const typeName = (typed: string) => {
    if (insertedLength(name, typed) < 2) return edit({ name: variableNameOf(typed) });
    // Several characters at once are pasted. The field shows a name, never a value.
    const pasted = readPastedName(typed);
    if (pasted.kind === "refused" || (pasted.kind === "name" && typed.includes("-----BEGIN"))) {
      return setProblem({ field: "name", text: gt`Paste one key at a time, as NAME=value.` });
    }
    if (pasted.kind === "name") return edit({ name: variableNameOf(typed.trim()) });
    // The end of the name that was there may now be at the end of the value, and nothing tells.
    if (name !== "" && typed.at(-1) === name.at(-1)) {
      return setProblem({ field: "name", text: gt`Clear the name, then paste again.` });
    }
    edit({ name: pasted.name });
    // The field of the value has one line: it would drop the others.
    const hasLines = pasted.value.includes("\n");
    typeValue(hasLines ? "" : pasted.value);
    if (hasLines) refuseLines();
  };
  const explain = <E>(
    cause: Cause.Cause<E>,
    title: string,
    changed = gt`This key changed in the meantime. What you typed is still here: check it, then save again.`,
  ) => {
    const error = Cause.squash(cause);
    if (!isVaultError(error)) {
      const refused = isAuthorizationError(error) ? thrownErrorMessage(error, m) : null;
      // It may have been saved all the same: only the list tells.
      Dialog.alert(
        title,
        refused ?? gt`The server did not confirm. Check the list before you try again.`,
      );
      return;
    }
    switch (error._tag) {
      case "BotSecretNameInvalidError":
        return refuse({
          field: "name",
          text:
            name.trim().length > NAME_MAX_CHARS
              ? gt`At most ${{ count: NAME_MAX_CHARS }} characters.`
              : gt`Use letters, numbers and _, and start with a letter.`,
        });
      case "BotSecretNameReservedError":
        return refuse({
          field: "name",
          text: gt`Yunoo or a provider already uses this name. Choose another one.`,
        });
      case "BotSecretNameTakenError":
        return refuse({
          field: "name",
          text:
            error.botId === null
              ? gt`All bots already get a key with this name.`
              : gt`${{ bot: nameOf(error.botId) }} already gets a key with this name.`,
          takenBy: error.secretId,
        });
      case "BotSecretValueTooShortError":
        return refuse({
          field: "value",
          text: gt`At least ${{ count: BOT_SECRET_VALUE_MIN_CHARS }} characters.`,
        });
      case "BotSecretValueInvalidError":
        return refuse({
          field: "value",
          text:
            error.reason === "too-long"
              ? gt`At most ${{ count: BOT_SECRET_VALUE_MAX_CHARS }} characters.`
              : gt`Some characters in this value are not allowed. Copy it again.`,
        });
      case "BotSecretBotUnavailableError":
        return Dialog.alert(
          title,
          error.reason === "gone"
            ? gt`A chosen bot no longer exists. Check who can use the key.`
            : gt`The server cannot read ${{ bot: nameOf(error.botId) }} right now. Take this bot out, or try again later.`,
        );
      case "BotSecretNotFoundError":
        return Dialog.alert(title, gt`This key no longer exists.`);
      case "BotSecretChangedError":
        setIsFollowing(true);
        return Dialog.alert(title, changed);
      case "BotSecretStorageError":
        return Dialog.alert(
          title,
          error.reason === "busy"
            ? gt`The server could not save this just now. Try again.`
            : gt`The server cannot read or save its keys.`,
        );
    }
  };

  /** Asks before bots lose the key under its name: the access itself, or only the old name. */
  const askToRemove = (from: BotSecret, removing: ReadonlyArray<BotId>) => {
    const losing = withoutAccess(changes.access ?? from.access, removing);
    const renamed = removing.filter((id) => !losing.includes(id));
    const names = conjunction(losing.map(nameOf));
    const isCounted = losing.length > NAMED_MAX;
    const message = [
      ...(isCounted ? [names] : []),
      ...(losing.length === 0
        ? []
        : [
            gt`Background work that uses this key stops. A bot may have kept it: to cut it for good, change it at the service too.`,
          ]),
      ...(renamed.length === 0
        ? []
        : [
            gt`The key no longer reaches ${{ bots: conjunction(renamed.map(nameOf)) }} as ${{ name: from.name }}, and background work that uses it stops.`,
          ]),
    ].join("\n\n");
    if (losing.length === 0) {
      return ask({
        title: gt`Rename ${{ name: from.name }}?`,
        message,
        confirmText: gt({ context: "button, gives a key another name" })`Rename`,
      });
    }
    return ask({
      title: isCounted
        ? gt`${plural(
            { count: losing.length },
            {
              one: part`Remove access for ${{ count: losing.length }} bot?`,
              other: part`Remove access for ${{ count: losing.length }} bots?`,
            },
          )}`
        : gt`Remove access for ${{ bots: names }}?`,
      message,
      confirmText: gt({ context: "button, takes a key away from bots" })`Remove access`,
    });
  };

  const add = async () => {
    const result = await create({
      environmentId,
      input: {
        name: name.trim(),
        description: (edits.purpose ?? "").trim(),
        value: Redacted.make(value.trim()),
        access: accessAfter(NEW_KEY, edits, bots),
      },
    });
    if (result._tag !== "Success") {
      explain(result.cause, gt`Could not add the key`);
      return null;
    }
    return reachesBots(result.value.effects)
      ? gt`Key added. It counts from each bot's next message.`
      : gt`Key added.`;
  };

  const save = async (from: BotSecret) => {
    const send = (confirmedRemoving: ReadonlyArray<BotId>) =>
      update({
        environmentId,
        input: {
          id: from.id,
          version: from.version,
          ...changes,
          ...(value === "" ? {} : { value: Redacted.make(value.trim()) }),
          confirmedRemoving,
        },
      });
    let result = await send([]);
    // It asks again when another bot would lose the key since.
    while (result._tag === "Success" && result.value._tag === "confirm") {
      const { removing } = result.value;
      if (!(await askToRemove(from, removing))) return null;
      result = await send(removing);
    }
    if (result._tag !== "Success") {
      explain(result.cause, gt`Could not save the key`);
      return null;
    }
    return result.value._tag === "saved" && reachesBots(result.value.effects)
      ? gt`Key saved. Changes count from each bot's next message.`
      : gt`Key saved.`;
  };

  const erase = async (from: BotSecret) => {
    const isSure = await ask({
      title: gt`Delete ${{ name: from.name }}?`,
      message: gt`Bots stop getting this key, and background work that uses it stops. To cut the key for good, change it at the service too.`,
      confirmText: gt`Delete key`,
    });
    if (!isSure) return null;
    const result = await remove({
      environmentId,
      input: { id: from.id, version: from.version },
    });
    if (result._tag === "Success") return gt`Key deleted.`;
    explain(
      result.cause,
      gt`Could not delete the key`,
      gt`This key changed in the meantime. Check it before you delete it.`,
    );
    return null;
  };

  /** One at a time. Once it went through, the page stays busy: it closes. */
  const run = async (change: () => Promise<string | null>, onDone: (said: string) => void) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const said = await change();
    if (said !== null) return onDone(said);
    running.current = false;
    setBusy(false);
  };

  return {
    secret,
    name,
    value,
    purpose: edits.purpose ?? base.description,
    edits,
    problem,
    busy,
    isDirty,
    /** Nothing the server would refuse for being empty. */
    isComplete: name.trim() !== "" && (secret !== null ? isDirty : value.trim() !== ""),
    edit,
    typeName,
    typeValue,
    submit: (onDone: (said: string) => void) =>
      hasLostLines(value) ? refuseLines() : run(secret === null ? add : () => save(secret), onDone),
    erase: (from: BotSecret, onDone: (said: string) => void) => run(() => erase(from), onDone),
  };
}
