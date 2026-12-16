// Shared with the client settings form; keep schema code browser-safe.
import {
  CliArgsString,
  CustomModelSetting,
  makeBinaryPathSetting,
  makeProviderSettingsSchema,
} from "@yunoo/contracts";
import { tokenizeCliArgs } from "@yunoo/shared/cliArgs";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * Flags yunoo sets itself on `omp acp`, or that would undo what it sets, so a launch argument must
 * not repeat them. yunoo runs each thread in its own folder (`--cwd`) and reopens omp's saved
 * session after a restart, which `--no-session` would never write and `--restore` would replace.
 * `--session-dir` stays allowed: omp saves and reopens sessions in that folder alike.
 */
const MANAGED_FLAGS = [
  "--mode",
  "--approval-mode",
  "--auto-approve",
  "--yolo",
  "--append-system-prompt",
  "--system-prompt",
  "--continue",
  "-c",
  "--resume",
  "-r",
  "--session-id",
  "--restore",
  "--no-session",
  "--cwd",
];

const LaunchArgs = CliArgsString.check(
  Schema.makeFilter((value) => {
    const managed = MANAGED_FLAGS.find((flag) =>
      tokenizeCliArgs(value).some((token) => token === flag || token.startsWith(`${flag}=`)),
    );
    return managed === undefined || `yunoo manages ${managed} for OhMyPi.`;
  }),
);

export const OmpSettings = makeProviderSettingsSchema(
  {
    // Off by default like Kiro: users opt in from Settings.
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("omp").pipe(
      Schema.annotateKey({
        title: "Binary path",
        description: "Path to the OhMyPi CLI binary.",
        providerSettingsForm: { placeholder: "omp", clearWhenEmpty: "omit" },
      }),
    ),
    launchArgs: LaunchArgs.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Launch arguments",
        description: "Additional CLI arguments passed after omp acp on session start.",
        providerSettingsForm: { clearWhenEmpty: "omit" },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["binaryPath", "launchArgs"],
  },
);
export type OmpSettings = typeof OmpSettings.Type;
