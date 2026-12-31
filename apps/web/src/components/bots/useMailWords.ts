import type { BotMessage } from "@yunoo/contracts";
import { useGT } from "gt-react";

import type { BotActivityEntry } from "./botProfile.logic";

type MailEntry = Extract<BotActivityEntry, { readonly direction: string }>;

/** What a message between two bots is called, from the side of one of them. */
export function useMailWords() {
  const gt = useGT();
  return {
    label: (entry: MailEntry, name: string) => {
      if (entry.message.fromOwner === true) {
        return entry.direction === "sent"
          ? gt`You answered ${{ name }} in its place`
          : gt`You answered in place of ${{ name }}`;
      }
      return {
        "sent:question": gt`Sent a question to ${{ name }}`,
        "sent:handoff": gt`Sent a handoff to ${{ name }}`,
        "sent:reply": gt`Sent a reply to ${{ name }}`,
        "received:question": gt`Received a question from ${{ name }}`,
        "received:handoff": gt`Received a handoff from ${{ name }}`,
        "received:reply": gt`Received a reply from ${{ name }}`,
      }[`${entry.direction}:${entry.kind}`];
    },
    state: ({ kind, state }: Pick<MailEntry, "kind" | "state">) =>
      ({
        sent: gt`Sent`,
        waiting: gt`Waiting`,
        answered: kind === "reply" ? gt`Replied` : gt`Answered`,
        held: gt`Waiting for you`,
        dropped: gt`Not delivered`,
      })[state],
    /** Why it did not arrive, when the server says. */
    dropped: ({ dropReason }: Pick<BotMessage, "dropReason">) => {
      switch (dropReason) {
        case "loop":
          return gt`Refused: these bots wrote each other too many messages in an hour. You have nothing to do.`;
        case "recipient-gone":
          return gt`The bot or the thread it was for no longer exists`;
        case "sender-gone":
          return gt`The bot or the thread that sent it no longer exists`;
        case "stopped":
          return gt`You had stopped this exchange`;
        case "other-space":
          return gt`These two bots are no longer in the same space`;
        default:
          return null;
      }
    },
  };
}
