import * as Schema from "effect/Schema";

import { AutomationId } from "./automation.ts";
import { BotId } from "./bots.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { GitHubKeyKind } from "./providerSetup.ts";

/** The agents bots run while protection is on. */
export const BotsAgent = Schema.Literals(["claude", "codex"]);
export type BotsAgent = typeof BotsAgent.Type;

/**
 * What the `provider.auth.*` calls take as an instance to sign the bots themselves in to an agent.
 * No provider in the settings may answer to these.
 */
export const BOTS_SIGN_IN_INSTANCE_IDS: Readonly<Record<BotsAgent, ProviderInstanceId>> = {
  claude: ProviderInstanceId.make("yunoo-bots-claude"),
  codex: ProviderInstanceId.make("yunoo-bots-codex"),
};

/** The same, for the one sign-in to GitHub all the bots share. */
export const BOTS_GITHUB_SIGN_IN_INSTANCE_ID = ProviderInstanceId.make("yunoo-bots-github");

/** Where the owner ends a key of the bots' at GitHub, by its kind. */
export const BOTS_GITHUB_KEY_PAGES: Readonly<Record<GitHubKeyKind, string>> = {
  account: "https://github.com/settings/applications",
  token: "https://github.com/settings/personal-access-tokens",
};

/**
 * What signing the bots out of GitHub answers, in `message`, once no key they had can still work.
 * Any other answer says why one may.
 */
export const BOTS_GITHUB_ENDED =
  "The bots are signed out of GitHub, and GitHub no longer takes their key.";
export const BOTS_GITHUB_NO_KEY =
  "The bots have no sign-in to GitHub, and Yunoo has no record of a key they were given.";

/** `unknown`: protection is off, the agent is missing, or it did not answer. */
export const BotsSignIn = Schema.Literals(["connected", "notConnected", "expired", "unknown"]);
export type BotsSignIn = typeof BotsSignIn.Type;
/** For a screen: `checking` until the first answer, which may take seconds. */
const ShownSignIn = Schema.Literals([...BotsSignIn.literals, "checking"]);

const SetupFailure = Schema.Struct({
  /** `refused`: the person closed the window. `notAllowed`: the machine didn't accept them. */
  reason: Schema.Literals(["refused", "notAllowed", "noAnswer", "download", "failed"]),
  /** In English, for whoever helps. */
  detail: Schema.String,
  /** The command that closes the owner's home folder, when other accounts can open it: nothing changed. */
  closeHome: Schema.optionalKey(Schema.String),
  at: Schema.String,
});

/** How protection goes on for this server, and where that is at. */
const BotProtectionSetup = Schema.Struct({
  /**
   * `window`: `botProtection.turnOn` does it, once this machine's own window got the password.
   * `command`: `command` does, in a terminal there. `none`: protection doesn't run on this machine.
   */
  turnOn: Schema.Literals(["window", "command", "none"]),
  /** False where protection doesn't hold even when it is on, as an earlier Yunoo let it go on there. */
  holds: Schema.optionalKey(Schema.Boolean),
  command: Schema.String,
  /** `preparing` downloads the bots' agents; `password` waits for the person; then nothing stops it. */
  step: Schema.NullOr(Schema.Literals(["preparing", "password", "applying"])),
  /** Why the last try, since this server started, left protection off. */
  failure: Schema.NullOr(SetupFailure),
  /**
   * The same for `botProtection.turnOff`, which goes as `turnOn` says. Absent from a server that
   * only turns it off by its command: `command` with `--off`.
   */
  turnOff: Schema.optionalKey(
    Schema.Struct({
      step: Schema.NullOr(Schema.Literals(["password", "applying"])),
      /** Once root had started, `isOn` says whether protection is still on. */
      failure: Schema.NullOr(SetupFailure),
      /** What the last one left the owner to look at, in English; null when nothing. */
      left: Schema.NullOr(Schema.String),
      /**
       * The kinds of the bots' GitHub keys that may still work: after a try that failed, and for
       * as long as protection is off, whatever turned it off.
       */
      gitHubKeysLeft: Schema.Array(GitHubKeyKind),
    }),
  ),
});
export type BotProtectionSetup = typeof BotProtectionSetup.Type;

export class BotProtectionError extends Schema.TaggedError<BotProtectionError>()(
  "BotProtectionError",
  {
    /**
     * `off`: apps are off in the settings. `unavailable`: see `setup.turnOn`. `busy`: it is being
     * turned the other way.
     */
    reason: Schema.Literals(["off", "unavailable", "busy"]),
  },
) {
  override get message(): string {
    return this.reason === "off"
      ? "Apps are turned off on this server."
      : this.reason === "busy"
        ? "Protection is already changing on this server."
        : "This server can't change protection by itself.";
  }
}

const ProtectedBot = Schema.Struct({ id: BotId, name: Schema.String });

/** What protection means for the bots now, or would mean once on. */
export const BotProtectionState = Schema.Struct({
  isOn: Schema.Boolean,
  /** When it went on, as an ISO date; null while it is off or when that can't be read. */
  since: Schema.NullOr(Schema.String),
  setup: BotProtectionSetup,
  /**
   * Scheduled tasks an agent made before Yunoo noted which prompts a bot wrote: one may be a bot's,
   * and goes on under the owner's account. Only while protection is off, and when it can be read.
   */
  unsignedTasks: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: AutomationId, name: Schema.String })),
  ),
  agents: Schema.Array(
    Schema.Struct({
      agent: BotsAgent,
      signInInstanceId: ProviderInstanceId,
      /** Null while the bots don't have this agent. */
      version: Schema.NullOr(Schema.String),
      signIn: ShownSignIn,
      /** The bots that run on this agent, so need its sign-in. */
      bots: Schema.Array(ProtectedBot),
    }),
  ),
  /** Bots start without it, but can't push, fetch or follow a pull request. */
  gitHub: Schema.Struct({
    signInInstanceId: ProviderInstanceId,
    signIn: ShownSignIn,
    /** The GitHub account, once connected. */
    login: Schema.NullOr(Schema.String),
  }),
  /** The bots that don't start under protection, whatever is signed in. */
  blocked: Schema.Array(
    Schema.Struct({
      ...ProtectedBot.fields,
      /** `agent`: `detail` names an agent protection doesn't run. `signIn`: `detail` names the
       * variable of the bot's provider that holds a key or an address of the owner's. */
      reason: Schema.Literals(["agent", "signIn"]),
      detail: Schema.String,
    }),
  ),
  /** The bots that start without some of their provider's settings: the keys of these alone. */
  leftOut: Schema.Array(
    Schema.Struct({ ...ProtectedBot.fields, settings: Schema.Array(Schema.String) }),
  ),
  /** The ids of the bots whose files don't read: whether these start isn't known. */
  unread: Schema.Array(Schema.String),
});
export type BotProtectionState = typeof BotProtectionState.Type;

/** A protected bot's turn did not start, or failed: the bots' sign-in to that agent is missing or expired. */
export const BOTS_SIGN_IN_ERROR_CODES: Readonly<Record<BotsAgent, string>> = {
  claude: "yunoo_bots_sign_in_claude",
  codex: "yunoo_bots_sign_in_codex",
};
/** A protected bot can't start as it is set up; the failure's message says why. */
export const BOT_CANNOT_START_ERROR_CODE = "yunoo_bot_cannot_start";
