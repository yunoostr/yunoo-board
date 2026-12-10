// @effect-diagnostics nodeBuiltinImport:off - Build bootstrap reads optional root env files before an Effect runtime exists.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { applyLegacyEnv } from "@yunoo/shared/legacyEnv";

type Environment = Readonly<Record<string, string | undefined>>;

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");

/** The repo's `.env` and `.env.local` under the process env, which wins. */
export function loadRepoEnv({
  baseEnv = process.env,
  repoRoot = REPO_ROOT,
}: {
  readonly baseEnv?: Environment;
  readonly repoRoot?: string;
} = {}): Record<string, string | undefined> {
  return {
    ...readEnvFile(NodePath.join(repoRoot, ".env")),
    ...readEnvFile(NodePath.join(repoRoot, ".env.local")),
    ...baseEnv,
  };
}

function readEnvFile(path: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = NodeFS.existsSync(path)
    ? NodeUtil.parseEnv(NodeFS.readFileSync(path, "utf8"))
    : {};
  applyLegacyEnv(env);
  return env;
}
