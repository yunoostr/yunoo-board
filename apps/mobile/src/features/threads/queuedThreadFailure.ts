import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

/** Why a start or a change of a queued thread failed; null when it did not. */
export function queuedThreadFailure<A, E>(
  result: AtomCommandResult<A, E>,
  resolve: MessageResolver,
): {
  /** The connection went before the answer: the server may have done it. */
  readonly unanswered: boolean;
  readonly text: string;
} | null {
  if (result._tag === "Success") return null;
  if (isAtomCommandOutcomeUnknown(result)) {
    return {
      unanswered: true,
      text: resolve(
        msg(
          "The connection was lost before the answer came. Nothing is sent again by itself: look at the thread once the connection is back.",
        ),
      ),
    };
  }
  return {
    unanswered: false,
    text:
      errorDisplayMessage(squashAtomCommandFailure(result), resolve) ??
      resolve(msg("Check the connection and try again.")),
  };
}
