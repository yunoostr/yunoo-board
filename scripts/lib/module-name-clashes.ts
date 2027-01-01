// A declaration keeps its `.d`, so `tool.cjs` and the `tool.d.cts` that types it do not clash.
const MODULE = /\.[cm]?[jt]sx?$/u;

/**
 * The modules that share a path once its case and extension are ignored. A Mac's or Windows' disk
 * ignores the case and an import may leave out the extension, so one file is loaded for the other.
 */
export const moduleNameClashes = (
  files: ReadonlyArray<string>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const modules = new Set(files.filter((file) => MODULE.test(file)));
  return [
    ...Map.groupBy(modules, (file) => file.replace(MODULE, "").toLowerCase()).values(),
  ].filter((group) => group.length > 1);
};
