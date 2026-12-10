import { describe, expect, it } from "vite-plus/test";

import { applyLegacyEnv, legacyEnvName, withLegacyEnv, withLegacyEnvNames } from "./legacyEnv.ts";

const legacy = (name: string) => legacyEnvName(`YUNOO_${name}`);

describe("applyLegacyEnv", () => {
  it("moves a name defined only in its old spelling and warns", () => {
    const env: Record<string, string | undefined> = { [legacy("PORT")]: "1", OTHER: "x" };
    const warnings: Array<string> = [];
    expect(applyLegacyEnv(env, (message) => warnings.push(message))).toEqual([legacy("PORT")]);
    expect(env).toEqual({ YUNOO_PORT: "1", OTHER: "x" });
    expect(warnings).toEqual([`${legacy("PORT")} is deprecated, use YUNOO_PORT`]);
  });

  it("lets the new name win without a warning when both are defined", () => {
    const env: Record<string, string | undefined> = { [legacy("HOME")]: "old", YUNOO_HOME: "new" };
    const warnings: Array<string> = [];
    expect(applyLegacyEnv(env, (message) => warnings.push(message))).toEqual([]);
    expect(env).toEqual({ [legacy("HOME")]: "old", YUNOO_HOME: "new" });
    expect(warnings).toEqual([]);
  });

  it("keeps the VITE_ prefix", () => {
    const env: Record<string, string | undefined> = { [`VITE_${legacy("X")}`]: "v" };
    const warnings: Array<string> = [];
    applyLegacyEnv(env, (message) => warnings.push(message));
    expect(env).toEqual({ VITE_YUNOO_X: "v" });
    expect(warnings).toEqual([`VITE_${legacy("X")} is deprecated, use VITE_YUNOO_X`]);
  });
});

describe("old spellings for one version", () => {
  it("adds them to a name list and to an environment", () => {
    expect(withLegacyEnvNames(["YUNOO_HOME", "PATH"])).toEqual([
      "YUNOO_HOME",
      legacy("HOME"),
      "PATH",
    ]);
    expect(withLegacyEnv({ YUNOO_THREAD_ID: "t", PATH: "/bin" })).toEqual({
      YUNOO_THREAD_ID: "t",
      [legacy("THREAD_ID")]: "t",
      PATH: "/bin",
    });
  });
});
