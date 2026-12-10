const LEGACY_ENV = /^(VITE_)?T3CODE_/;

/**
 * Moves each legacy variable that has no new-name twin to its new name, warning once per name, and returns
 * the old names it moved. Child processes see only the new name. Remove with the next version.
 */
export function applyLegacyEnv(
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = console.warn,
): ReadonlyArray<string> {
  const moved: Array<string> = [];
  for (const legacy of Object.keys(env)) {
    if (!LEGACY_ENV.test(legacy)) continue;
    const current = legacy.replace(LEGACY_ENV, (_, vite = "") => `${vite}YUNOO_`);
    if (env[current] !== undefined) continue;
    warn(`${legacy} is deprecated, use ${current}`);
    env[current] = env[legacy];
    delete env[legacy];
    moved.push(legacy);
  }
  return moved;
}
