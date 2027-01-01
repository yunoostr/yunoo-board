import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  BOT_SECRET_VALUE_MAX_CHARS,
  BOT_SECRET_VALUE_MIN_CHARS,
  type BotId,
  type BotSecretId,
  BotSecretUpdateError,
  EnvironmentAuthorizationError,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT, useLocale, useMessages } from "gt-react";

/** Why a key was not saved, and the field to say it under. */
export interface SecretProblem {
  readonly field: "name" | "value" | "access" | "form";
  readonly text: string;
  /** The key that already has the name. */
  readonly takenBy?: BotSecretId;
  /** The key is no longer the one the person was changing. */
  readonly keyChanged?: boolean;
  /** The same thing sent again can work. */
  readonly canRetry?: boolean;
}

const isSecretError = Schema.is(BotSecretUpdateError);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);

/** What to say of a key the server refused, or did not answer about. */
export function useSecretProblem() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  return (
    error: Parameters<typeof isSecretError>[0],
    context: {
      readonly value: string;
      readonly botName: (id: BotId) => string;
      /** The person was deleting the key, not saving it. */
      readonly deleting: boolean;
    },
  ): SecretProblem => {
    if (!isSecretError(error)) {
      return {
        field: "form",
        canRetry: true,
        text:
          (isAuthorizationError(error) ? thrownErrorMessage(error, m) : null) ??
          gt`The server did not confirm. Check the list before you try again.`,
      };
    }
    const count = (chars: number) => new Intl.NumberFormat(locale).format(chars);
    switch (error._tag) {
      case "BotSecretNameInvalidError":
        return {
          field: "name",
          text: gt`Use letters, numbers and _, and start with a letter.`,
        };
      case "BotSecretNameReservedError":
        return {
          field: "name",
          text: gt`Yunoo or a provider already uses this name. Choose another one.`,
        };
      case "BotSecretNameTakenError":
        return {
          field: "name",
          takenBy: error.secretId,
          text:
            error.botId === null
              ? gt`All bots already get a key with this name.`
              : gt`${{ bot: context.botName(error.botId) }} already gets a key with this name.`,
        };
      case "BotSecretValueTooShortError":
        return {
          field: "value",
          text: context.value.includes("\n")
            ? gt`At least one line needs ${{ count: count(BOT_SECRET_VALUE_MIN_CHARS) }} characters.`
            : gt`At least ${{ count: count(BOT_SECRET_VALUE_MIN_CHARS) }} characters.`,
        };
      case "BotSecretValueInvalidError":
        return {
          field: "value",
          text:
            error.reason === "too-long"
              ? gt`At most ${{ count: count(BOT_SECRET_VALUE_MAX_CHARS) }} characters.`
              : gt`Some characters in this value are not allowed. Copy it again.`,
        };
      case "BotSecretBotUnavailableError":
        return {
          field: "access",
          canRetry: true,
          text:
            error.reason === "gone"
              ? gt`A chosen bot no longer exists. Check who can use the key.`
              : gt`The server cannot read ${{ bot: context.botName(error.botId) }} right now. Take this bot out, or try again later.`,
        };
      case "BotSecretNotFoundError":
        return { field: "form", text: gt`This key no longer exists.` };
      case "BotSecretChangedError":
        return {
          field: "form",
          canRetry: true,
          keyChanged: true,
          text: context.deleting
            ? gt`This key changed in the meantime. Check it before you delete it.`
            : gt`This key changed in the meantime. What you typed is still here: check it, then save again.`,
        };
      case "BotSecretStorageError":
        return {
          field: "form",
          canRetry: true,
          text:
            error.reason === "busy"
              ? gt`The server could not save this just now. Try again.`
              : gt`The server cannot read or save its keys.`,
        };
    }
  };
}
