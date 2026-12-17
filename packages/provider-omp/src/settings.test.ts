import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { OmpSettings } from "./settings.ts";

const decode = Schema.decodeUnknownResult(OmpSettings);
const decodeDefaults = Schema.decodeSync(OmpSettings);
const rejection = (launchArgs: string) => {
  const result = decode({ launchArgs });
  return result._tag === "Failure" ? result.failure.message : undefined;
};

describe("OmpSettings", () => {
  it("is off by default and runs the omp on PATH", () => {
    assert.deepEqual(decodeDefaults({}), {
      enabled: false,
      binaryPath: "omp",
      launchArgs: "",
      customModels: [],
    });
  });

  it("refuses the flags Yunoo manages", () => {
    for (const flag of [
      "--mode",
      "--approval-mode",
      "--auto-approve",
      "--yolo",
      "--append-system-prompt",
      "--system-prompt",
      "--continue",
      "--resume",
      "--session-id",
      "--restore",
      "--no-session",
      "--cwd",
    ]) {
      assert.include(rejection(flag) ?? "", `Yunoo manages ${flag} for OhMyPi.`);
      assert.include(
        rejection(`--no-lsp ${flag}=value`) ?? "",
        `Yunoo manages ${flag} for OhMyPi.`,
      );
    }
    assert.include(rejection("-c") ?? "", "Yunoo manages -c for OhMyPi.");
    assert.include(rejection("-r abc") ?? "", "Yunoo manages -r for OhMyPi.");
  });

  it("keeps other arguments, including ones that only start like a managed flag", () => {
    for (const launchArgs of [
      "",
      "--no-lsp",
      "--system-prompt-template file.md",
      '--model "a b"',
      "--session-dir ~/omp-sessions",
      "--no-extensions",
    ]) {
      assert.isUndefined(rejection(launchArgs), launchArgs);
    }
    // Quotes do not hide a flag: the launcher splits the string the same way.
    assert.include(rejection('--model "--yolo"') ?? "", "Yunoo manages --yolo for OhMyPi.");
  });
});
