import type { OrchestrationV2TurnItemStatus } from "@yunoo/contracts";
import { type Msg, msg } from "gt-react";

/** The badge of a message that did not simply arrive. */
export const MESSAGE_STATUS_LABELS: Readonly<Record<OrchestrationV2TurnItemStatus, string | Msg>> =
  {
    idle: msg({ context: "status of a message in a conversation" })`idle`,
    pending: msg({ context: "status of a message in a conversation" })`pending`,
    running: msg({ context: "status of a message in a conversation" })`running`,
    waiting: msg({ context: "status of a message in a conversation" })`waiting`,
    completed: msg({ context: "status of a message in a conversation" })`completed`,
    failed: msg({ context: "status of a message in a conversation" })`failed`,
    cancelled: msg({ context: "status of a message in a conversation" })`cancelled`,
    interrupted: msg({ context: "status of a message in a conversation" })`interrupted`,
  };
