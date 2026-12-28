import type { WorkflowReviewedFile } from "@yunoo/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { DEFINITION_FILE } from "./definitionTarget.ts";

// Enough to read any real workflow whole, without one huge file or folder filling a client.
const SHOWN_OF_A_FILE = 100_000;
const SHOWN_IN_ALL = 1_000_000;
/** A file past this is known by its size, its time and its start, and never read whole. */
const READ_WHOLE_UP_TO = 1_000_000;

export interface WorkflowFilesOnDisk {
  readonly directory: string;
  readonly directoryLinksTo: string | null;
  readonly single: boolean;
  readonly files: ReadonlyArray<WorkflowReviewedFile>;
  /** Null when the folder cannot be read. */
  readonly digest: string | null;
}

/**
 * The files the workflow engine would load from `target`, read as text. Nothing here loads one:
 * loading a file runs it.
 */
export const readWorkflowFiles = Effect.fn("workflowFilesReview.read")(function* (target: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const hash = (bytes: Uint8Array) =>
    digest.digest(Digest.sha256, bytes).pipe(Effect.map(Hex.encode), Effect.orDie);

  const single = DEFINITION_FILE.test(path.basename(target));
  const directory = single ? path.dirname(target) : target;
  const realPath = (at: string) =>
    fileSystem.realPath(at).pipe(
      Effect.map((real) => (real === at ? null : real)),
      Effect.orElseSucceed(() => null),
    );
  const directoryLinksTo = yield* realPath(directory);

  // A folder not made yet holds nothing. One that cannot be listed may hold anything.
  const listed = yield* fileSystem.readDirectory(directory).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed<string[]>([])),
    Effect.option,
  );
  if (Option.isNone(listed)) {
    return {
      directory,
      directoryLinksTo,
      single,
      files: [],
      digest: null,
    } satisfies WorkflowFilesOnDisk;
  }
  const names = listed.value
    .filter((name) => (single ? name === path.basename(target) : DEFINITION_FILE.test(name)))
    .toSorted();

  const read = Effect.fnUntraced(function* (name: string) {
    const at = path.join(directory, name);
    const link = yield* fileSystem.readLink(at).pipe(Effect.orElseSucceed(() => null));
    // A link to nothing yet still says where the code would come from.
    const linksTo = link === null ? null : ((yield* realPath(at)) ?? link);
    const content = yield* Effect.gen(function* () {
      const info = yield* fileSystem.stat(at);
      // Anything else, such as a pipe, could keep a read waiting for good.
      if (info.type !== "File") return null;
      if (Number(info.size) <= READ_WHOLE_UP_TO) {
        const bytes = yield* fileSystem.readFile(at);
        return { bytes, isWhole: true, mark: yield* hash(bytes) };
      }
      const bytes = yield* fileSystem.stream(at, { bytesToRead: READ_WHOLE_UP_TO }).pipe(
        Stream.runCollect,
        Effect.map((chunks) => Buffer.concat(chunks)),
      );
      const time = Option.match(info.mtime, { onNone: () => "", onSome: (at) => at.toISOString() });
      return { bytes, isWhole: false, mark: `${yield* hash(bytes)} ${info.size} ${time}` };
    }).pipe(Effect.orElseSucceed(() => null));
    return { name, linksTo, content };
  });
  const found = yield* Effect.forEach(names, read, { concurrency: 4 });

  let left = SHOWN_IN_ALL;
  const files = found.map(({ name, linksTo, content }): WorkflowReviewedFile => {
    if (content === null) return { name, linksTo, source: null, isCut: false };
    const text = new TextDecoder().decode(content.bytes);
    const source = text.slice(0, Math.min(SHOWN_OF_A_FILE, left));
    left -= source.length;
    return { name, linksTo, source, isCut: !content.isWhole || source.length < text.length };
  });
  return {
    directory,
    directoryLinksTo,
    single,
    files,
    // No path holds a null character, so two different folders never read the same here.
    digest: yield* hash(
      new TextEncoder().encode(
        [
          target,
          directoryLinksTo ?? "",
          ...found.flatMap(({ name, linksTo, content }) => [
            name,
            linksTo ?? "",
            content?.mark ?? "unread",
          ]),
        ].join("\0"),
      ),
    ),
  } satisfies WorkflowFilesOnDisk;
});
