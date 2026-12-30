import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import { isLostTransportCause } from "@yunoo/client-runtime/rpc";
import type { BotLayout, EnvironmentId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { type BotLayoutChange, changeBotLayout } from "../../state/bot-layout-changes";
import { botEnvironment } from "../../state/bots";
import { ENVIRONMENT_REQUEST_INTERRUPTED } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";

/** The server refuses a longer name. */
const GROUP_NAME_MAX_LENGTH = 64;

/** Asks for a group's name, and says why when what was typed cannot be one. */
export function promptBotGroupName(request: {
  readonly title: string;
  readonly initialValue: string;
  readonly confirmText: string;
  readonly failureTitle: string;
  readonly onName: (name: string) => void;
}) {
  Dialog.prompt({
    title: request.title,
    placeholder: m(msg("Group name")),
    initialValue: request.initialValue,
    confirmText: request.confirmText,
    onConfirm: (typed) => {
      const name = typed.trim();
      if (name !== "" && name.length <= GROUP_NAME_MAX_LENGTH) {
        request.onName(name);
        return;
      }
      Dialog.alert(
        request.failureTitle,
        m(msg`A group's name has 1 to ${{ max: GROUP_NAME_MAX_LENGTH }} characters.`),
      );
    },
  });
}

/**
 * Saves a change to the order and groups of a machine's bots, and says when it could not. The
 * change starts from the order as it is once those asked before it are saved, and returns null when
 * nothing is left to change.
 */
export function useSaveBotLayout(environmentId: EnvironmentId) {
  const setLayout = useAtomCommand(botEnvironment.setLayout, { reportFailure: false });
  return (failureTitle: string, change: BotLayoutChange) => {
    const send = async (next: BotLayout) => {
      const result = await setLayout({ environmentId, input: next });
      if (result._tag === "Success") return result.value;
      Dialog.alert(
        failureTitle,
        // The server may have applied it: only the list tells, once it is back.
        isLostTransportCause(result.cause)
          ? m(ENVIRONMENT_REQUEST_INTERRUPTED)
          : (errorDisplayMessage(Cause.squash(result.cause), m) ??
              m(msg("Check the connection and try again."))),
      );
      return null;
    };
    void changeBotLayout(environmentId, change, send).then((live) => {
      if (!live) Dialog.alert(failureTitle, m(msg("Check the connection and try again.")));
    });
  };
}
