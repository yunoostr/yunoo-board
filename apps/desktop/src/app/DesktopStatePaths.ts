import { HOME_DIR_NAME, resolveDefaultHome } from "@yunoo/shared/legacyHome";
import * as Option from "effect/Option";

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(yunooHome: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(yunooHome)) {
    return Option.none();
  }
  const trimmed = yunooHome.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly yunooHome: Option.Option<string>;
}): string {
  const defaultHome = input.joinPath(input.homeDirectory, HOME_DIR_NAME);
  const baseDir = Option.getOrElse(normalizeConfiguredBaseDir(input.yunooHome), () => defaultHome);
  return baseDir === defaultHome
    ? resolveDefaultHome(input.homeDirectory, input.joinPath)
    : baseDir;
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly yunooHome: Option.Option<string>;
}): string {
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.yunooHome));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}
