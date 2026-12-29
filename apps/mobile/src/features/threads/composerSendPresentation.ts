import {
  alternateComposerDispatchAction,
  type ActiveTurnComposerAction,
} from "@yunoo/client-runtime/state/composer-dispatch";
import { msg, type Msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

import type { FollowUpBehavior } from "../../lib/followUpBehavior";

export interface ComposerSendPresentation {
  readonly label: string;
  readonly icon:
    | "arrow.up"
    | "tray.and.arrow.up"
    | "checkmark"
    | "list.number"
    | "arrow.turn.left.up";
  readonly action: ActiveTurnComposerAction | null;
  readonly alternate: ActiveTurnComposerAction | null;
  readonly offersFollowUpChoice: boolean;
}

const ACTION_LABEL: Record<ActiveTurnComposerAction, string | Msg> = {
  queue: msg({ context: "verb, sends the message after the current turn" })`Queue`,
  steer: msg({ context: "verb, sends the message into the running turn" })`Steer`,
  restart: msg({ context: "verb, restarts the turn with the message" })`Restart`,
};

export function resolveComposerSendPresentation(
  input: {
    readonly editingQueuedMessage: boolean;
    readonly running: boolean;
    readonly canSteer: boolean;
    readonly followUpBehavior: FollowUpBehavior;
    readonly deliveryDeferred: boolean;
  },
  resolve: MessageResolver = m,
): ComposerSendPresentation {
  if (input.editingQueuedMessage) {
    return {
      label: resolve(msg("Update queued message")),
      icon: "checkmark",
      action: null,
      alternate: null,
      offersFollowUpChoice: false,
    };
  }
  if (!input.running) {
    return {
      label: input.deliveryDeferred
        ? resolve(ACTION_LABEL.queue)
        : resolve(msg({ context: "verb, sends the message" })`Send`),
      icon: input.deliveryDeferred ? "tray.and.arrow.up" : "arrow.up",
      action: null,
      alternate: null,
      offersFollowUpChoice: false,
    };
  }
  const action: ActiveTurnComposerAction = input.canSteer ? input.followUpBehavior : "queue";
  const alternate = alternateComposerDispatchAction(action);
  return {
    label: resolve(ACTION_LABEL[action]),
    icon: action === "steer" ? "arrow.turn.left.up" : "list.number",
    action,
    alternate: input.canSteer ? alternate : null,
    offersFollowUpChoice: input.canSteer,
  };
}

export type ComposerTrailingAction = "stop" | "resume" | "send";

/**
 * The buttons that end the composer, in order. Stop or Resume takes Send's place only while there
 * is nothing to send; a turn that can be stopped keeps its Stop in every other state.
 */
export function composerTrailingActions(input: {
  readonly canStop: boolean;
  readonly canResume: boolean;
  readonly hasContent: boolean;
  readonly editingQueuedMessage: boolean;
  /** False while dictation holds the draft. */
  readonly showsSend: boolean;
}): ReadonlyArray<ComposerTrailingAction> {
  const nothingToSend = !input.hasContent && !input.editingQueuedMessage;
  if (nothingToSend && input.canStop) return ["stop"];
  const actions: ComposerTrailingAction[] = input.canStop ? ["stop"] : [];
  if (input.showsSend) actions.push(nothingToSend && input.canResume ? "resume" : "send");
  return actions;
}
