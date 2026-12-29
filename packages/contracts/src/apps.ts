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

export const AppAccount = Schema.Struct({
  id: Schema.String,
  /** The app's slug. */
  app: Schema.String,
  /** `expired` asks for a new sign-in; `stopped` was revoked or disabled. */
  status: Schema.Literals(["connected", "expired", "stopped"]),
  /** The bots that may use it, to read or to write. */
  botIds: Schema.Array(BotId),
});
export type AppAccount = typeof AppAccount.Type;

export const AppAccounts = Schema.Struct({
  accounts: Schema.Array(AppAccount),
  /** With accounts, they are the last known ones. */
  problem: Schema.optionalKey(AppsProblem),
});
export type AppAccounts = typeof AppAccounts.Type;

/** Yunoo's own record of what bots may use could not be read. */
export class AppsError extends Schema.TaggedError<AppsError>()("AppsError", {
  message: Schema.String,
}) {}
