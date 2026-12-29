import { type EnvironmentId, type ThreadId, WS_METHODS } from "@yunoo/contracts";
import { resolveWorkspaceFilePath, workspaceRelativeFilePath } from "@yunoo/shared/path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { request } from "../rpc/client.ts";
import { findWorkspaceLinkMatch } from "../workspaceBasenameLookup.ts";
import { createEnvironmentQueryAtomFamily } from "./runtime.ts";

const LOCATION_STALE_TIME_MS = 30 * 60_000;
const LOCATION_IDLE_TTL_MS = 60 * 60_000;

/** Where the file a reply hands over is, once it is not at the path as written. */
export type ReplyFileLocation =
  | { readonly kind: "found"; readonly path: string }
  /** A folder, or a file outside the thread's workspace: its link opens it, a row cannot. */
  | { readonly kind: "link" }
  | { readonly kind: "missing" };

export interface ReplyFileLocationInput {
  readonly threadId: ThreadId;
  readonly cwd: string;
  readonly path: string;
  /** The path as the agent wrote it, when it is relative. */
  readonly relativePath: string | null;
  /** The reply in the timeline: the commands above it say where the agent worked. */
  readonly reply: { readonly sourceThreadId: string; readonly sourceItemId: string } | null;
}

export class ReplyFileLocationError extends Schema.TaggedError<ReplyFileLocationError>()(
  "ReplyFileLocationError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not look for the file a reply names.";
  }
}

type LinkSearch = Parameters<typeof findWorkspaceLinkMatch>[0];

/** Looks where the file's own link would. A request that fails rejects: it says nothing. */
export async function locateReplyFile(
  input: Pick<ReplyFileLocationInput, "cwd" | "path" | "relativePath">,
  host: Pick<LinkSearch, "otherProjectRoots" | "agentDirectories" | "searchEntries"> & {
    readonly readKinds: (
      paths: ReadonlyArray<string>,
    ) => Promise<ReadonlyArray<"file" | "directory" | "other" | null>>;
  },
): Promise<ReplyFileLocation> {
  const { cwd, path, relativePath } = input;
  const written = await host.readKinds([path]);
  if (written[0] !== null) return { kind: "link" };
  if (relativePath === null) return { kind: "missing" };
  const match = await findWorkspaceLinkMatch({
    ...host,
    relativePath,
    cwd,
    readKinds: async (paths) =>
      paths.length === 1 && paths[0] === path ? written : host.readKinds(paths),
  });
  if (match === null) return { kind: "missing" };
  const found = resolveWorkspaceFilePath(match, cwd);
  return workspaceRelativeFilePath(found, cwd) === null
    ? { kind: "link" }
    : { kind: "found", path: found };
}

export function createReplyFileLocationAtomFamily<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, E>,
  options: {
    /** Holds these requests to the limit that signing file URLs has. */
    readonly limited: <A, Err, Req>(
      environmentId: EnvironmentId,
      effect: Effect.Effect<A, Err, Req>,
    ) => Effect.Effect<A, Err, Req>;
    readonly searchedFolders: (
      environmentId: EnvironmentId,
      input: ReplyFileLocationInput,
    ) => Pick<LinkSearch, "otherProjectRoots" | "agentDirectories">;
  },
) {
  return createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:reply-files:location",
    execute: Effect.fn("replyFiles.locate")(function* (input: ReplyFileLocationInput) {
      const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      const { environmentId } = supervisor.target;
      const run = Effect.runPromiseWith(
        yield* Effect.context<EnvironmentSupervisor.EnvironmentSupervisor>(),
      );
      return yield* Effect.tryPromise({
        try: (signal) =>
          locateReplyFile(input, {
            ...options.searchedFolders(environmentId, input),
            readKinds: async (paths) => {
              const metadata = await run(
                options.limited(
                  environmentId,
                  request(WS_METHODS.filesystemGetMetadata, { paths: [...paths] }),
                ),
                { signal },
              );
              return metadata.entries.map((entry) => entry?.kind ?? null);
            },
            searchEntries: async (search) =>
              (
                await run(
                  options.limited(environmentId, request(WS_METHODS.projectsSearchEntries, search)),
                  { signal },
                )
              ).entries,
          }),
        catch: (cause) => new ReplyFileLocationError({ cause }),
      });
    }),
    // A search walks the project: scrolling a missing file back on screen does not repeat it.
    staleTimeMs: LOCATION_STALE_TIME_MS,
    idleTtlMs: LOCATION_IDLE_TTL_MS,
  });
}
