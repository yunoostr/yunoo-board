/** What turning protection off does around its administrator step, from the command and the app. */
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type * as ProcessRunner from "../processRunner.ts";
import { botsAccountExists } from "./BotAccount.ts";
import {
  GITHUB_KEYS_FILE,
  GITHUB_NOT_ASKED,
  makeGitHubKeys,
  signOutOfGitHub,
} from "./BotGitHub.ts";
import { MAC_JOB_FILE } from "./macLaunch.ts";
import { BOTS_ACCOUNT, BOTS_GROUP, BOTS_HOME, onWindows } from "./scripts.ts";
import { WIN_ROOT } from "./winLaunch.ts";

/** Whether this Mac or Windows still holds anything protection made, whatever part of it went. */
export const isLeft = Effect.fn("protect.isLeft")(function* (
  runner: ProcessRunner.ProcessRunner["Service"],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (onWindows) {
    const isThere = yield* fs.exists(WIN_ROOT).pipe(Effect.orElseSucceed(() => true));
    return isThere || (yield* botsAccountExists(runner));
  }
  const names = yield* fs
    .readDirectory(path.dirname(BOTS_HOME))
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  if (names.some((name) => name.startsWith(path.basename(BOTS_HOME)))) return true;
  if (yield* fs.exists(MAC_JOB_FILE).pipe(Effect.orElseSucceed(() => false))) return true;
  // Records cut short have no number yet, so `id` doesn't know them.
  for (const record of [`/Users/${BOTS_ACCOUNT}`, `/Groups/${BOTS_GROUP}`]) {
    const isThere = yield* runner
      .run({
        command: "/usr/bin/dscl",
        args: [".", "-read", record, "RecordName"],
        timeout: "10 seconds",
      })
      .pipe(
        Effect.map(({ code }) => code === 0),
        Effect.orElseSucceed(() => false),
      );
    if (isThere) return true;
  }
  return false;
});

/** Turning protection off stopped on the way. */
export class DeactivationError extends Schema.TaggedError<DeactivationError>()(
  "DeactivationError",
  {
    reason: Schema.String,
    /** Protection is noted as on again: the bots' account is still there. */
    isStillOn: Schema.Boolean,
    hasLeftGitHub: Schema.Boolean,
  },
) {
  override get message(): string {
    return [
      this.reason,
      this.isStillOn
        ? "Protection is still on. Run this again to turn it off."
        : "Run this again to finish turning protection off.",
      ...(this.hasLeftGitHub ? ["The bots are already signed out of GitHub, as said above."] : []),
    ].join("\n");
  }
}

interface Failed {
  readonly message: string;
}

/**
 * Takes the bots' GitHub key back before their account goes. Gives what to tell the owner, none
 * when there is no such account, and whether that account has no key any more.
 */
export const leaveGitHub = Effect.fn("protect.leaveGitHub")(function* <E1, E2>(
  runner: ProcessRunner.ProcessRunner["Service"],
  /** None once the owner's account is gone: there is nowhere to note a key. */
  stateDir: Option.Option<string>,
  files: {
    /** A file's text, `null` when there is none; fails when it is there and can't be read. */
    readonly read: (file: string) => Effect.Effect<string | null, E1>;
    readonly write: (file: string, text: string) => Effect.Effect<void, E2>;
  },
) {
  if (!(yield* botsAccountExists(runner))) {
    return { hasLeft: false, said: Option.none() };
  }
  const path = yield* Path.Path;
  const file = Effect.fromOption(
    Option.map(stateDir, (folder) => path.join(folder, GITHUB_KEYS_FILE)),
  );
  const keys = makeGitHubKeys({
    read: file.pipe(Effect.flatMap(files.read)),
    write: (text) => file.pipe(Effect.flatMap((name) => files.write(name, text))),
  });
  const said = yield* signOutOfGitHub(runner, BOTS_ACCOUNT, keys);
  return {
    hasLeft: Option.isSome(said),
    said: Option.some(Option.getOrElse(said, () => GITHUB_NOT_ASKED)),
  };
});

/**
 * Everything after the administrator's agreement: until then nothing changes. The server stops
 * sending bots to the account before the account goes, and an `off` that stops while the account
 * is still there leaves protection on, as it was. Gives what the root script said.
 */
export const deactivate = Effect.fn("protect.deactivate")(function* <
  E1 extends Failed,
  E2 extends Failed,
  E3 extends Failed,
  R1,
  R2,
>(input: {
  readonly runner: ProcessRunner.ProcessRunner["Service"];
  /** Where protection is noted; none once the owner's account is gone. */
  readonly notes: Option.Option<{ readonly on: string; readonly off: string }>;
  /** What the note said, when it was on. */
  readonly before: Option.Option<string>;
  readonly write: (file: string, text: string) => Effect.Effect<void, E1>;
  readonly remove: (file: string) => Effect.Effect<void, E2>;
  /** Whether the bots' account has no GitHub key any more. What GitHub answers never stops it. */
  readonly leaveGitHub: Effect.Effect<boolean, never, R1>;
  /** The root script. */
  readonly off: Effect.Effect<string, E3, R2>;
}) {
  const { before, notes, remove, write } = input;
  if (Option.isSome(notes)) {
    // Without it, a chat set aside later still comes back, only apart.
    if (Option.isSome(before)) {
      yield* write(notes.value.off, before.value).pipe(Effect.ignore);
    }
    yield* remove(notes.value.on).pipe(
      Effect.mapError(
        (error) =>
          new DeactivationError({
            reason: error.message,
            isStillOn: Option.isSome(before),
            hasLeftGitHub: false,
          }),
      ),
    );
  }
  let isStillOn = false;
  const restore = Effect.gen(function* () {
    if (Option.isNone(before) || Option.isNone(notes)) return;
    if (!(yield* botsAccountExists(input.runner))) return;
    yield* write(notes.value.on, before.value);
    isStillOn = true;
    yield* remove(notes.value.off).pipe(Effect.ignore);
  }).pipe(Effect.ignore);
  let hasLeftGitHub = false;
  const out = yield* Effect.gen(function* () {
    hasLeftGitHub = yield* input.leaveGitHub;
    return yield* input.off;
  }).pipe(
    Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : restore)),
    Effect.mapError(
      (error) => new DeactivationError({ reason: error.message, isStillOn, hasLeftGitHub }),
    ),
  );
  if (Option.isSome(notes) && listed(out, "unreturned").length === 0) {
    yield* remove(notes.value.off).pipe(Effect.ignore);
  }
  return out;
});

const listed = (out: string, name: "kept" | "lost" | "unreturned" | "apart") =>
  [...out.matchAll(new RegExp(`^${name}=(.+)$`, "gm"))].map((match) => match[1]!);

/** The bots' chat folders that keep files off doesn't bring back, as the root script prints them. */
export const chatsKept = (out: string) =>
  [...out.matchAll(/^stays=(all|\d+)\t([^\n]+)$/gm)].map(([, count, folder]) =>
    count === "all" ? `- ${folder}: all of it` : `- ${folder}: ${count} file(s) or folder(s)`,
  );

/** What to tell `owner` once protection is off and the root script said `out`. */
export const offReport = (
  owner: string,
  out: string,
  /** The bots' files were erased too. */
  isErased: boolean,
) => {
  const kept = listed(out, "kept");
  const lost = listed(out, "lost");
  const unreturned = listed(out, "unreturned").map((folder) => `- ${folder}`);
  const chats = chatsKept(out);
  const apart = [...new Set(listed(out, "apart"))];
  return [
    `Protection is off: bots run under ${owner} again.`,
    ...(isErased || unreturned.length === 0
      ? []
      : [
          `These chat folders could not be brought back to ${owner}'s, so nothing in ${BOTS_HOME} was erased. Run this again, or look at them as an administrator:`,
          ...unreturned,
        ]),
    ...(isErased || chats.length === 0
      ? []
      : [
          "What the bots wrote in their chats is back in your bots' folders, but links, hidden files, git repositories and agents' instructions, which stay here:",
          ...chats,
        ]),
    ...(apart.length === 0
      ? []
      : [
          "Some of their files are in a folder of their own, to look at before you use them:",
          ...apart.map((folder) => `- ${folder}`),
        ]),
    ...(isErased
      ? [`Their account and its files in ${BOTS_HOME} are gone.`]
      : [
          kept.length === 0
            ? "Their account is signed out of Claude Code, Codex and GitHub."
            : `These sign-ins of their account could not be removed: ${kept.join(", ")}.`,
          lost.length === 0
            ? "Their sign-ins to Claude Code and Codex, if they had any, wait where only an administrator can read them, and come back when you turn protection on again."
            : `These could not be kept for the next time, so the bots will sign in again: ${lost.join(", ")}.`,
          `Until \`yunoo protect --off --delete\`, ${BOTS_HOME} keeps their conversations, their agents' settings and the rest of their files.`,
        ]),
  ].join("\n");
};

/** Whether the owner has something to look at on their machine after `out`. */
export const leavesSomething = (out: string) =>
  (["kept", "unreturned", "apart"] as const).some((name) => listed(out, name).length > 0) ||
  chatsKept(out).length > 0;
