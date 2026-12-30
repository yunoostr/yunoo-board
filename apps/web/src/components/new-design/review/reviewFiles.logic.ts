import type { DiffFileTreeEntry } from "../../diffs/DiffFileTree";

export interface ReviewFolder {
  /** Empty for the files at the root. */
  readonly path: string;
  readonly files: ReadonlyArray<DiffFileTreeEntry & { readonly name: string }>;
}

/** The changed files under their folders, both in the order the review reads them. */
export function reviewFolders(
  entries: ReadonlyArray<DiffFileTreeEntry>,
): ReadonlyArray<ReviewFolder> {
  const folders = new Map<string, Array<DiffFileTreeEntry & { readonly name: string }>>();
  for (const entry of entries) {
    const slash = entry.path.lastIndexOf("/");
    const folder = entry.path.slice(0, Math.max(slash, 0));
    const file = { ...entry, name: entry.path.slice(slash + 1) };
    const files = folders.get(folder);
    if (files) files.push(file);
    else folders.set(folder, [file]);
  }
  return [...folders].map(([path, files]) => ({ path, files }));
}
