import * as Schema from "effect/Schema";

import { BotId } from "./bots.ts";

/** An app with at least one connected account here. */
export const ComposioLinkedApp = Schema.Struct({
  slug: Schema.String,
  /** Composio's name for it, as plain text; the slug when the catalog could not be read. */
  name: Schema.String,
  accounts: Schema.Int,
  /** The name of the app's only account. Null in `ComposioStatus`, which read-only devices get. */
  label: Schema.NullOr(Schema.String),
});
export type ComposioLinkedApp = typeof ComposioLinkedApp.Type;

/** What this Yunoo has connected through Composio. */
export const ComposioApps = Schema.Struct({
  /** The most used apps first. */
  apps: Schema.Array(ComposioLinkedApp),
  /** Accounts that ask for a new sign-in: `apps` leaves them out. */
  expired: Schema.Int,
});
export type ComposioApps = typeof ComposioApps.Type;

/**
 * The key's state on the server. The key itself never travels to a client. While `checking`, and
 * when `stale` (Composio did not answer), the apps are the last known ones.
 */
export const ComposioStatus = Schema.Struct({
  state: Schema.Literals([
    "none",
    "checking",
    "connected",
    "stale",
    "rejected-key",
    "missing-permission",
    "unreadable",
  ]),
  /** Epoch milliseconds, or null when it is not known. */
  keySavedAt: Schema.NullOr(Schema.Number),
  linked: ComposioApps,
  /** Calls bots made since the start of the server's month; null when they could not be counted. */
  callsThisMonth: Schema.NullOr(Schema.Int),
});
export type ComposioStatus = typeof ComposioStatus.Type;

export const ComposioSetKeyInput = Schema.Struct({
  key: Schema.RedactedFromValue(Schema.String),
  /** What the person agreed each bot loses, as a `confirm` answer listed it. */
  confirmedLosing: Schema.Array(Schema.Struct({ botId: BotId, accountId: Schema.String })),
});
export type ComposioSetKeyInput = typeof ComposioSetKeyInput.Type;

export const ComposioSetKeyResult = Schema.Union([
  Schema.TaggedStruct("saved", {
    linked: ComposioApps,
    /** At least one bot has a right on one of these accounts, given under an earlier key. */
    botsHaveAccess: Schema.Boolean,
  }),
  /** Nothing is saved: with this key, each of these bots loses these accounts. */
  Schema.TaggedStruct("confirm", {
    bots: Schema.Array(
      Schema.Struct({
        id: BotId,
        /** Its id when its file cannot be read. */
        name: Schema.String,
        accountIds: Schema.Array(Schema.String),
      }),
    ),
  }),
]);
export type ComposioSetKeyResult = typeof ComposioSetKeyResult.Type;

/** Carries a reason and nothing else: no part of the key, nor of Composio's answer. */
export class ComposioKeyError extends Schema.TaggedError<ComposioKeyError>()("ComposioKeyError", {
  reason: Schema.Literals([
    /** The server's apps setting is off. */
    "off",
    /** A Composio Connect key (`ck_`), which opens no project. */
    "connect-key",
    "rejected-key",
    "missing-permission",
    "limit",
    "unavailable",
    /** Another program holds the key file. */
    "file-busy",
    /** The server could not read or write its own data. */
    "storage",
  ]),
}) {
  override get message(): string {
    switch (this.reason) {
      case "off":
        return "Apps are turned off on this server.";
      case "connect-key":
        return "This is a Composio Connect key. Yunoo needs a project key.";
      case "rejected-key":
        return "Composio does not accept this key.";
      case "missing-permission":
        return "This Composio key lacks a permission Yunoo needs.";
      case "limit":
        return "Composio's limit is reached.";
      case "unavailable":
        return "Composio could not be reached.";
      case "file-busy":
        return "Another program holds the Composio key file.";
      case "storage":
        return "The server could not read or write its Composio data.";
    }
  }
}
