const LEGACY_ENV = /^(VITE_)?T3(CODE)?_/;
const CURRENT_ENV = /^(VITE_)?YUNOO_/;

/** The old spelling of a `YUNOO_` name, kept for one version. */
export const legacyEnvName = (name: string): string =>
  name.replace(CURRENT_ENV, (_, vite = "") => `${vite}T3CODE_`);

/** `names` plus the old spelling of each `YUNOO_` name. */
export const withLegacyEnvNames = <T extends string>(
  names: ReadonlyArray<T>,
): ReadonlyArray<string> =>
  names.flatMap((name) => (CURRENT_ENV.test(name) ? [name, legacyEnvName(name)] : [name]));

/** `env` plus the old spelling of each `YUNOO_` variable, for processes that still read it. */
export const withLegacyEnv = <T extends Record<string, string>>(
  env: T,
): Record<string, string> => ({
  ...env,
  ...Object.fromEntries(
    Object.entries(env)
      .filter(([name]) => CURRENT_ENV.test(name))
      .map(([name, value]) => [legacyEnvName(name), value]),
  ),
});

const warned = new Set<string>();
const warnOnce = (message: string) => {
  if (warned.has(message)) return;
  warned.add(message);
  // @effect-diagnostics-next-line globalConsole:off -- Runs before any Effect runtime exists.
  console.warn(message);
};

/**
 * Moves each old-spelling variable that has no new-name twin to its new name, warning once per
 * name, and returns the old names it moved. Child processes see only the new name.
 * Remove with the next version.
 */
export function applyLegacyEnv(
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = warnOnce,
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
