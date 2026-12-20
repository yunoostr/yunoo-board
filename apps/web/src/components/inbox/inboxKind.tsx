import type { InboxItem } from "@yunoo/contracts";

import type { BouilleState } from "../bots/Bouille";

/** An open decision keeps the bot waiting; an update, or a decision already taken, means it finished. */
export const inboxBouilleState = (
  item: Pick<InboxItem, "kind" | "doneAt" | "outcome">,
): BouilleState =>
  item.doneAt !== null ||
  item.outcome !== undefined ||
  item.kind === "task-done" ||
  item.kind === "preview-ready"
    ? "done"
    : "waiting";
