import type { EnvironmentId, FilesystemEntryMetadata } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";

import { filesystemEnvironment, useFilesystemReadAccess } from "~/state/filesystem";
import { useDebouncedValue } from "~/state/queries";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { placesOfFile } from "./briefFiles.logic";
import type { FileState } from "./briefMarks";

/** Where the files a brief names are looked for, and nowhere else. */
export interface BriefPlaces {
  /** Null on a machine that is not read from here. */
  readonly environmentId: EnvironmentId | null;
  readonly project: { readonly title: string; readonly folder: string } | null;
  readonly botFolder: string | null;
  /** False while a folder is still to come: a file not found yet may be in it. */
  readonly areAllKnown: boolean;
}

/** As many paths as the server takes in one question. */
const PATHS_ASKED = 64;
const TYPING_MS = 300;

type Found = FilesystemEntryMetadata["kind"] | "none";

/** What is at the paths the brief names, as they were when they were first shown. */
export function useBriefFiles(
  places: BriefPlaces,
  names: ReadonlyArray<string>,
): (name: string) => FileState {
  const { areAllKnown, environmentId } = places;
  const roots = [places.project?.folder, places.botFolder].filter((root) => root != null);
  const { canReadFiles } = useFilesystemReadAccess(environmentId);
  const read = useAtomQueryRunner(filesystemEnvironment.getMetadata, {
    reportFailure: false,
    refresh: true,
  });
  const [found, setFound] = useState<ReadonlyMap<string, Found>>(new Map());
  const asked = useRef(new Set<string>());
  const wanted = useDebouncedValue(
    [...new Set(names.flatMap((name) => placesOfFile(name, roots)))].join("\n"),
    TYPING_MS,
  );
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- asks the server for the files named since, once each
  useEffect(() => {
    if (environmentId === null || !canReadFiles) return;
    const paths = wanted.split("\n").filter((path) => path !== "" && !asked.current.has(path));
    for (let at = 0; at < paths.length; at += PATHS_ASKED) {
      const some = paths.slice(at, at + PATHS_ASKED);
      for (const path of some) asked.current.add(path);
      void read({ environmentId, input: { paths: some } }).then((answer) => {
        if (!AsyncResult.isSuccess(answer)) {
          // Not read is not missing: it is asked again the next time the brief changes.
          for (const path of some) asked.current.delete(path);
          return;
        }
        const { entries } = answer.value;
        setFound(
          (known) =>
            new Map([
              ...known,
              ...some.map((path, index) => [path, entries[index]?.kind ?? "none"] as const),
            ]),
        );
      });
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the runner is new on each render and always asks the same server
  }, [environmentId, canReadFiles, wanted]);

  return (name) => {
    const at = placesOfFile(name, roots).map((path) => found.get(path));
    if (at.includes("file")) return "file";
    if (at.some((each) => each === "directory" || each === "other")) return "folder";
    return areAllKnown && at.length > 0 && at.every((each) => each === "none")
      ? "missing"
      : "unknown";
  };
}
