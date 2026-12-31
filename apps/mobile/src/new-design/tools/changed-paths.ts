import type { VcsStatusResult } from "@yunoo/contracts";

const NONE: ReadonlySet<string> = new Set();

/**
 * The changed files as the list of `cwd` names them. Git names them from the root of the
 * repository, which can be above the folder the list shows.
 */
export function changedPathsUnder(
  cwd: string | null,
  workingTree: Pick<VcsStatusResult["workingTree"], "rootPath" | "files"> | null,
): ReadonlySet<string> {
  if (cwd === null || workingTree === null || workingTree.files.length === 0) return NONE;
  const root = workingTree.rootPath?.replaceAll("\\", "/").replace(/\/+$/u, "");
  const folder = cwd.replaceAll("\\", "/").replace(/\/+$/u, "");
  const above =
    root !== undefined && folder.startsWith(`${root}/`) ? `${folder.slice(root.length + 1)}/` : "";
  return new Set(
    workingTree.files.flatMap(({ path }) =>
      path.startsWith(above) ? [path.slice(above.length)] : [],
    ),
  );
}
