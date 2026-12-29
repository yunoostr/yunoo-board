import {
  type AtomCommandResult,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { AppConnectionError } from "@yunoo/contracts";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";

export const isConnectionError = Schema.is(AppConnectionError);

/** What to say when an account could not be connected or disconnected. */
export function useConnectionErrorText() {
  const gt = useGT();
  return <A, E>(
    result: Extract<AtomCommandResult<A, E>, { readonly _tag: "Failure" }>,
    name: string,
  ): string => {
    const failure = squashAtomCommandFailure(result);
    switch (isConnectionError(failure) ? failure.reason : null) {
      case "off":
        return gt`Apps are turned off on this computer.`;
      case "not-connectable":
        return gt`Yunoo cannot connect ${{ name }} yet.`;
      case "codes-needed":
        return gt`Composio no longer has the codes of your ${{ name }} app. Paste them again.`;
      case "refused-codes":
        return gt`Composio does not accept these codes. Copy them again from your ${{ name }} app, in full.`;
      case "unknown-account":
        return gt`This account was connected again or disconnected in the meantime.`;
      case "no-key":
        return gt`Composio is not connected on this computer.`;
      case "rejected-key":
        return gt`Composio does not accept your key.`;
      case "missing-permission":
        return gt`Your Composio key lacks a permission.`;
      case "limit":
        return gt`Composio’s limit is reached. Try again later.`;
      case "unavailable":
        return gt`Composio does not answer. Try again.`;
      case "storage":
        return gt`Could not save.`;
      case null:
        return isAtomCommandOutcomeUnknown(result)
          ? gt`The connection was cut: check your accounts before trying again.`
          : gt`Something went wrong. Try again.`;
    }
  };
}
