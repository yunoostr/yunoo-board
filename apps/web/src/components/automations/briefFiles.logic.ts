import {
  isAbsolutePath,
  isNetworkPath,
  isUncPath,
  resolveWorkspaceFilePath,
  workspaceRelativeFilePath,
} from "@yunoo/shared/path";

const PATH_LENGTH = 512;

/** The path a piece of code names, without the line it points at; null when it is not one. */
export const citedPath = (code: string): string | null => {
  if (code.length > PATH_LENGTH || !/^[^\s*?<>|"'`$(){}[\];,=]+$/.test(code)) return null;
  const path = code.replace(/(?::\d+){1,2}$/, "");
  return /[/\\]/.test(path) || /[^.]\.[a-zA-Z][a-zA-Z0-9]{0,7}$/.test(path) ? path : null;
};

/**
 * Where a cited file can be: under one of the folders, in their order. A path that leaves them has
 * no place: nothing outside is looked at.
 */
export const placesOfFile = (
  cited: string,
  roots: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const path = cited.replace(/(?::\d+){1,2}$/, "").replace(/^(?:\.\/)+/, "");
  if (path === "" || path.length > PATH_LENGTH || path.startsWith("~")) return [];
  if (isNetworkPath(path) || isUncPath(path)) return [];
  if (isAbsolutePath(path)) {
    return roots.some((root) => workspaceRelativeFilePath(path, root) !== null) ? [path] : [];
  }
  return roots.flatMap((root) => {
    const place = resolveWorkspaceFilePath(path, root);
    return workspaceRelativeFilePath(place, root) === null ? [] : [place];
  });
};
