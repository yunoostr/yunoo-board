import * as Schema from "effect/Schema";

import { BotId } from "./bots.ts";

/** The Atelier's own categories: Composio labels its apps with hundreds of overlapping ones. */
export const APP_CATEGORIES = [
  "code",
  "projects",
  "messages",
  "docs",
  "design",
  "data",
  "sales",
  "marketing",
  "finance",
  "calendar",
  "ai",
  "automation",
  "security",
] as const;
export type AppCategory = (typeof APP_CATEGORIES)[number];

/**
 * Why Composio gave nothing, or nothing newer than what is known: no key is saved here, the key is
 * refused or lacks a permission, its limit is reached, or it did not answer.
 */
export const AppsProblem = Schema.Literals([
  "no-key",
  "rejected-key",
  "missing-permission",
  "limit",
  "unavailable",
]);
export type AppsProblem = typeof AppsProblem.Type;

/** An app Composio can connect. Every text is Composio's, in English, as plain text. */
export const CatalogApp = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  description: Schema.String,
  /** `AppCategory` values; plain strings, so an older client decodes one it does not know. */
  categories: Schema.Array(Schema.String),
  /** Connecting it asks the person to register their own app with its provider first. */
  ownApp: Schema.optionalKey(Schema.Literal(true)),
  /** Yunoo cannot connect it: it takes an API key, or needs no account. */
  noSignIn: Schema.optionalKey(Schema.Literal(true)),
  /** Its logo is black only: it needs a light tile in the dark theme. */
  darkLogo: Schema.optionalKey(Schema.Literal(true)),
});
export type CatalogApp = typeof CatalogApp.Type;

/** Every app of the catalog, the most used first. */
export const AppsCatalog = Schema.Struct({
  apps: Schema.Array(CatalogApp),
  problem: Schema.optionalKey(AppsProblem),
});
export type AppsCatalog = typeof AppsCatalog.Type;

/** What a bot may do on one account: read only, or read and write. */
export const AppAccess = Schema.Literals(["read", "write"]);
export type AppAccess = typeof AppAccess.Type;

/** A bot that has a right on an account. */
export const AppAccountBot = Schema.Struct({
  id: BotId,
  access: AppAccess,
  /** Its file or its settings cannot be read: it has no access now, and gets it back with them. */
  waiting: Schema.optionalKey(Schema.Literal(true)),
});
export type AppAccountBot = typeof AppAccountBot.Type;

export const AppAccount = Schema.Struct({
  id: Schema.String,
  /** The app's slug. */
  app: Schema.String,
  /** `expired` asks for a new sign-in; `stopped` was revoked or disabled. */
  status: Schema.Literals(["connected", "expired", "stopped"]),
  /** The name Composio shows for it, such as an address; null when it has none. */
  label: Schema.NullOr(Schema.String),
  /** When it was connected, as an ISO date. */
  connectedAt: Schema.String,
  /** When this server first saw it lost, as an ISO date: Composio does not say when it happened. */
  lostAt: Schema.optionalKey(Schema.String),
  bots: Schema.Array(AppAccountBot),
});
export type AppAccount = typeof AppAccount.Type;

/**
 * What an approval to use an app names, next to the item's `prompt`, which stays the whole question
 * in one text. Clients word and lay out this; the names and arguments come from bots and apps, so
 * nothing in them is trusted.
 */
export const AppCallApproval = Schema.Struct({
  bot: Schema.Struct({ id: BotId, name: Schema.String }),
  /** Every bot up the chain that asked for the call, the nearest first. */
  askers: Schema.Array(
    Schema.Struct({
      id: BotId,
      name: Schema.String,
      /** Whether its own rights would allow the call. */
      allowed: Schema.Boolean,
    }),
  ),
  app: Schema.Struct({ slug: Schema.String, name: Schema.String }),
  account: Schema.Struct({
    label: Schema.NullOr(Schema.String),
    /** Its number in the Atelier, from 1, when the label does not tell it apart. */
    number: Schema.optionalKey(Schema.Number),
    /** The app's accounts could not be compared: the label may not be enough to tell which it is. */
    unsure: Schema.optionalKey(Schema.Literal(true)),
  }),
  tool: Schema.Struct({
    /** Composio's name for it, such as `GMAIL_SEND_EMAIL`. */
    name: Schema.String,
    title: Schema.String,
    kind: AppAccess,
  }),
  /** Exactly what is sent to the app. */
  arguments: Schema.Record(Schema.String, Schema.Json),
});
export type AppCallApproval = typeof AppCallApproval.Type;

export const AppAccounts = Schema.Struct({
  accounts: Schema.Array(AppAccount),
  /** With accounts, they are the last known ones. */
  problem: Schema.optionalKey(AppsProblem),
  /** Since when no bot can use them, the Composio plan having no calls left, as an ISO date. */
  pausedAt: Schema.optionalKey(Schema.String),
});
export type AppAccounts = typeof AppAccounts.Type;

/** One action of an app, by Composio's name for it and its title, in English. */
export const AppAction = Schema.Struct({ name: Schema.String, title: Schema.String });
export type AppAction = typeof AppAction.Type;

/** What each level lets a bot do on an app, by the rule the server checks before every call. */
export const AppActions = Schema.Struct({
  read: Schema.Array(AppAction),
  /** What reading and writing adds. */
  write: Schema.Array(AppAction),
  problem: Schema.optionalKey(AppsProblem),
});
export type AppActions = typeof AppActions.Type;

export const AppActionsInput = Schema.Struct({
  app: Schema.String.check(Schema.isPattern(/^[a-z0-9_-]{1,100}$/)),
});
export type AppActionsInput = typeof AppActionsInput.Type;

const AppAccountId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

export const AppSetAccessInput = Schema.Struct({
  accountId: AppAccountId,
  botId: BotId,
  access: Schema.Literals(["read", "write", "none"]),
});
export type AppSetAccessInput = typeof AppSetAccessInput.Type;

export class AppAccessError extends Schema.TaggedError<AppAccessError>()("AppAccessError", {
  reason: Schema.Literals([
    /** The server's apps setting is off: nothing can be given, only taken away. */
    "off",
    "unknown-account",
    "unknown-bot",
    /** Composio did not say whether the account is one of this server's. */
    "unavailable",
    "storage",
  ]),
}) {
  override get message(): string {
    switch (this.reason) {
      case "off":
        return "Apps are turned off on this server.";
      case "unknown-account":
        return "This account is no longer connected here.";
      case "unknown-bot":
        return "This bot no longer exists, or its file cannot be read.";
      case "unavailable":
        return "Composio could not be reached.";
      case "storage":
        return "The server could not read or save what bots may use.";
    }
  }
}

/** Why a call was not sent. It travels as a plain string: a client may not know the latest ones. */
export const AppCallReason = Schema.Literals([
  /** The bot has no right on this account, or the account does not exist. */
  "no-access",
  /** The bot has the right, but the account, or the Composio key, no longer opens the app. */
  "not-connected",
  /** The bot may only read with this account. */
  "read-only",
  "unknown-tool",
  /** A person was asked, and has not answered. */
  "asked",
  /** No person allowed it: they said no, did not answer, or nobody could be asked. */
  "not-approved",
  /** It held too much for a person to read before allowing it. */
  "too-long",
  /** The rights, or what the person was shown, changed meanwhile. */
  "changed",
  /** The bot was stopped before the call left. */
  "stopped",
  /** Every app was cut. */
  "cut",
  /** The server's apps setting was off. */
  "off",
  /** Who asked the bot to act could not be traced. */
  "unknown-origin",
  /** Composio did not answer before the call left, or the server could not read its own data. */
  "unavailable",
  /** Composio refused this tool for this account. */
  "app-refused",
  /** The Composio plan had no calls left. */
  "paused",
  /** Composio got too many calls at once. */
  "busy",
]);
export type AppCallReason = typeof AppCallReason.Type;

const AppCallBot = Schema.Struct({ id: BotId, name: Schema.String });

/** One call of a bot to an app. Never what was sent, nor what the app answered. */
export const AppHistoryCall = Schema.Struct({
  id: Schema.String,
  /** When it started, as an ISO date. */
  at: Schema.String,
  /** The bot, with its name at the time. */
  bot: AppCallBot,
  /** The bot that asked for this call. Only when the server knows it for certain. */
  askedBy: Schema.optionalKey(AppCallBot),
  /** The app's slug; null when the refused call named no account of this server. */
  app: Schema.NullOr(Schema.String),
  accountId: Schema.NullOr(Schema.String),
  /** Null when it is not a tool of the app, or could not be looked up. */
  tool: Schema.NullOr(
    Schema.Struct({
      /** Composio's name for it, such as `GMAIL_SEND_EMAIL`. */
      name: Schema.String,
      title: Schema.String,
      kind: AppAccess,
    }),
  ),
  /** What it was about, in 120 characters at most. */
  label: Schema.NullOr(
    Schema.Struct({
      /** `search`: the words looked for; `title`: what was made; `channel`: where it was written. */
      kind: Schema.String,
      text: Schema.String,
    }),
  ),
  /**
   * `pending` has no answer yet. `refused` was not sent. `failed` did not work, though the app may
   * have received it. `unsure` was cut short: nobody can say whether the app received it.
   */
  result: Schema.Literals(["pending", "ok", "refused", "failed", "unsure"]),
  /** An `AppCallReason`, on a refused call; an old one has none. */
  reason: Schema.optionalKey(Schema.String),
  /** How many times the bot made this refused call again within the hour, this one included. */
  times: Schema.Int,
});
export type AppHistoryCall = typeof AppHistoryCall.Type;

const AppHistoryPlace = Schema.Struct({ at: Schema.String, id: Schema.String });

export const AppHistoryInput = Schema.Struct({
  botId: Schema.optionalKey(BotId),
  app: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  /** Older than this call: `next` of the page before. */
  before: Schema.optionalKey(AppHistoryPlace),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100)),
  ),
});
export type AppHistoryInput = typeof AppHistoryInput.Type;

/** What bots did in the apps these last 30 days, the latest first. */
export const AppHistory = Schema.Struct({
  calls: Schema.Array(AppHistoryCall),
  next: Schema.optionalKey(AppHistoryPlace),
  /** Every bot and app of the whole history, whatever the filters. */
  bots: Schema.Array(AppCallBot),
  apps: Schema.Array(Schema.String),
});
export type AppHistory = typeof AppHistory.Type;

export const AppsStatus = Schema.Struct({
  /** Since when every app is cut, as an ISO date; null when bots may use what they were given. */
  cutAt: Schema.NullOr(Schema.String),
});
export type AppsStatus = typeof AppsStatus.Type;

/** An account that worked and no longer does. Told once, until it is signed in again or gone. */
export const LostApp = Schema.Struct({
  /** The account's id. */
  id: Schema.String,
  /** The app's slug. */
  app: Schema.String,
  name: Schema.String,
  /** As an `AppAccount`'s. */
  status: Schema.Literals(["expired", "stopped"]),
  /** When this server first saw it, as an ISO date: Composio does not say when it happened. */
  seenAt: Schema.String,
  /** The bots that keep their right on it, and cannot use it. */
  bots: Schema.Array(BotId),
  /** The app has other accounts here. */
  several: Schema.optionalKey(Schema.Literal(true)),
  /** As a `CatalogApp`'s. */
  ownApp: Schema.optionalKey(Schema.Literal(true)),
});
export type LostApp = typeof LostApp.Type;

/** The Composio plan has no calls left. Composio does not say when it starts again. */
export const AppsPause = Schema.Struct({
  /** When a call first found it, as an ISO date. */
  at: Schema.String,
  /** The person put the message away, on one of their devices. */
  seen: Schema.Boolean,
  /** The connected apps it stops. */
  apps: Schema.Array(Schema.Struct({ slug: Schema.String, name: Schema.String })),
});
export type AppsPause = typeof AppsPause.Type;

/** What stops bots from using the apps they were given. Never whose accounts: any device reads it. */
export const AppTroubles = Schema.Struct({
  lost: Schema.Array(LostApp),
  pause: Schema.NullOr(AppsPause),
});
export type AppTroubles = typeof AppTroubles.Type;

/** Puts away the message of the pause that began then, and of no later one. */
export const AppsDismissPauseInput = Schema.Struct({ at: Schema.String });
export type AppsDismissPauseInput = typeof AppsDismissPauseInput.Type;

/** Where Composio's sign-in pages live: nothing else is opened, in https only. */
export const APP_SIGN_IN_HOSTS: ReadonlySet<string> = new Set(["connect.composio.dev"]);

/** An account being connected in someone's browser, as every device sees it. */
export const AppSignIn = Schema.Struct({
  /** The id of the account, once it is connected. */
  id: Schema.String,
  /** The app's slug. */
  app: Schema.String,
  /** The account it signs in again: that one's bots move to the new one. */
  replaces: Schema.optionalKey(Schema.String),
  /**
   * `waiting` has a link to finish in a browser. `unanswered`: the link is over, and Composio has
   * not said yet whether the account was connected. The others are over, and leave the list later.
   */
  state: Schema.Literals(["waiting", "unanswered", "connected", "unfinished", "failed"]),
  /** Opened on the person's own device, only on `APP_SIGN_IN_HOSTS`. While `waiting`. */
  url: Schema.optionalKey(Schema.String),
});
export type AppSignIn = typeof AppSignIn.Type;

export const AppSignInInput = Schema.Struct({
  app: AppActionsInput.fields.app,
  /** The account to sign in again; without it, a new account is added. */
  replaces: Schema.optionalKey(AppAccountId),
  /**
   * The codes of the person's own app at the provider, by `AppOwnAppField` name. Without them, the
   * ones given before are used.
   */
  codes: Schema.optionalKey(Schema.Record(Schema.String, Schema.RedactedFromValue(Schema.String))),
});
export type AppSignInInput = typeof AppSignInInput.Type;

/** One code of the person's own app, as its provider calls it, in English. */
export const AppOwnAppField = Schema.Struct({
  name: Schema.String,
  label: Schema.String,
});
export type AppOwnAppField = typeof AppOwnAppField.Type;

/** What connecting an app through the person's own app at its provider takes. */
export const AppOwnApp = Schema.Struct({
  fields: Schema.Array(AppOwnAppField),
  /** The return address to register with the provider. */
  callbackUrl: Schema.String,
  /** The codes were given before, and Composio still has them. They are never sent back. */
  ready: Schema.Boolean,
  /** The app's only account, when disconnecting it deletes the codes from Composio. */
  codesGoWith: Schema.optionalKey(Schema.String),
});
export type AppOwnApp = typeof AppOwnApp.Type;

export const AppCancelSignInInput = Schema.Struct({ id: AppAccountId });
export type AppCancelSignInInput = typeof AppCancelSignInInput.Type;

/**
 * `connected`: the sign-in was already over, and the account stays. `unconfirmed`: Composio did not
 * answer, so a sign-in finished anyway still connects the account.
 */
export const AppCancelSignInResult = Schema.Literals(["canceled", "connected", "unconfirmed"]);
export type AppCancelSignInResult = typeof AppCancelSignInResult.Type;

export const AppDisconnectInput = Schema.Struct({
  accountId: AppAccountId,
  /** The bots the person was told lose this account. */
  confirmedBots: Schema.Array(BotId),
  /** The person was told that the codes of their own app go too: without it, they stay. */
  confirmedCodes: Schema.optionalKey(Schema.Boolean),
});
export type AppDisconnectInput = typeof AppDisconnectInput.Type;

export const AppDisconnectResult = Schema.Union([
  Schema.TaggedStruct("disconnected", {}),
  /** Nothing changed: the person was not told of one of these bots, or that the codes go too. */
  Schema.TaggedStruct("confirm", {
    bots: Schema.Array(AppAccountBot),
    codesGo: Schema.optionalKey(Schema.Boolean),
  }),
]);
export type AppDisconnectResult = typeof AppDisconnectResult.Type;

/** Carries a reason and nothing else of Composio's answer. */
export class AppConnectionError extends Schema.TaggedError<AppConnectionError>()(
  "AppConnectionError",
  {
    reason: Schema.Literals([
      /** The server's apps setting is off. */
      "off",
      /** It takes an API key, or no account. */
      "not-connectable",
      /** It takes the codes of the person's own app, and none were given. */
      "codes-needed",
      /** Composio did not take the codes: one is missing or malformed. */
      "refused-codes",
      "unknown-account",
      ...AppsProblem.literals,
      /** The server could not read or save its own data. */
      "storage",
    ]),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "off":
        return "Apps are turned off on this server.";
      case "not-connectable":
        return "Yunoo cannot connect this app.";
      case "codes-needed":
        return "This app takes the codes of your own app.";
      case "refused-codes":
        return "Composio did not take the codes.";
      case "unknown-account":
        return "This account is no longer connected here.";
      case "no-key":
        return "No Composio key is set.";
      case "rejected-key":
        return "Composio does not accept the key.";
      case "missing-permission":
        return "The Composio key lacks a permission this needs.";
      case "limit":
        return "Composio's limit is reached.";
      case "unavailable":
        return "Composio could not be reached.";
      case "storage":
        return "The server could not read or save what bots may use.";
    }
  }
}

/** Yunoo's own record of what bots may use, or did, could not be read. */
export class AppsError extends Schema.TaggedError<AppsError>()("AppsError", {
  message: Schema.String,
}) {}
