import type { ThreadId } from "@yunoo/contracts";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

/**
 * Whether the report of a thread that a bot's main chat started may join the turn the chat is at.
 * The bots answer, as joining can change what the turn may do. Without them, each report waits.
 */
export class ReportDelivery extends Context.Reference<{
  readonly mayJoin: (input: {
    /** The main chat. */
    readonly threadId: ThreadId;
    readonly childThreadId: ThreadId;
    readonly sentAt: DateTime.Utc;
  }) => Effect.Effect<boolean>;
}>("yunoo/orchestration-v2/ReportDelivery", {
  defaultValue: () => ({ mayJoin: () => Effect.succeed(false) }),
}) {}
