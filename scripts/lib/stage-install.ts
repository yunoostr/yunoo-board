import * as HostProcess from "@yunoo/shared/HostProcess";
import { resolveSpawnCommand } from "@yunoo/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { ChildProcess } from "effect/process";
import { parseAllDocuments, stringify } from "yaml";

const LOCKFILE = "pnpm-lock.yaml";
// CI turns --frozen-lockfile on by default, which would refuse to trim the lockfile.
const TRIM_LOCKFILE_ARGS = [
  "install",
  "--lockfile-only",
  "--no-frozen-lockfile",
  "--ignore-scripts",
] as const;
const INSTALL_ARGS = ["install", "--prod", "--frozen-lockfile"] as const;

const Dependencies = Schema.optionalKey(Schema.Record(Schema.String, Schema.String));
const ImporterDependencies = Schema.optionalKey(
  Schema.Record(Schema.String, Schema.Struct({ version: Schema.String })),
);
const Lockfile = Schema.Struct({
  importers: Schema.Record(
    Schema.String,
    Schema.Struct({
      dependencies: ImporterDependencies,
      devDependencies: ImporterDependencies,
      optionalDependencies: ImporterDependencies,
    }),
  ),
  packages: Schema.Record(
    Schema.String,
    Schema.Struct({
      resolution: Schema.Struct({
        integrity: Schema.optionalKey(Schema.String),
        tarball: Schema.optionalKey(Schema.String),
      }),
    }),
  ),
  snapshots: Schema.Record(
    Schema.String,
    Schema.Struct({ dependencies: Dependencies, optionalDependencies: Dependencies }),
  ),
});
type Lockfile = typeof Lockfile.Type;
const decodeLockfile = Schema.decodeUnknownEffect(Lockfile);
const decodeDocument = Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.Json));
const decodeManifest = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({ dependencies: Dependencies, devDependencies: Dependencies }),
  ),
);

export class StageLockfileUnreadableError extends Schema.TaggedError<StageLockfileUnreadableError>()(
  "StageLockfileUnreadableError",
  { lockfilePath: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Cannot read ${this.lockfilePath}.`;
  }
}

export class StageLockfileDriftError extends Schema.TaggedError<StageLockfileDriftError>()(
  "StageLockfileDriftError",
  { differences: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return [
      `The packaged dependencies differ from the repository's ${LOCKFILE}:`,
      ...this.differences.map((difference) => `  - ${difference}`),
      "Run `vp i` and commit the lockfile, or pin the package in pnpm-workspace.yaml.",
    ].join("\n");
  }
}

/** The environment without the variables that sign or notarize a build. */
export function withoutSigningVariables(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const signing = /^(?:(?:WIN_)?CSC_|APPLE_|AZURE_|YUNOO_(?:APPLE|MACOS|CLI_MAC_SIGN)_)/iu;
  return Object.fromEntries(Object.entries(environment).filter(([name]) => !signing.test(name)));
}

// A peer or patch suffix depends on what is installed around the package.
const withoutSuffix = (key: string) => key.split("(", 1)[0] ?? key;

function dependencyVersions(lock: Lockfile): ReadonlyMap<string, ReadonlySet<string>> {
  const versions = new Map<string, Set<string>>();
  for (const [key, snapshot] of Object.entries(lock.snapshots)) {
    for (const [name, version] of Object.entries({
      ...snapshot.dependencies,
      ...snapshot.optionalDependencies,
    })) {
      const edge = `${withoutSuffix(key)} > ${name}`;
      versions.set(edge, (versions.get(edge) ?? new Set()).add(withoutSuffix(version)));
    }
  }
  return versions;
}

const lockedVersions = (
  repository: Lockfile,
  folders: ReadonlyArray<string>,
  name: string,
): ReadonlyArray<string> =>
  folders.flatMap((folder) => {
    const importer = repository.importers[folder];
    const locked = importer?.dependencies?.[name] ?? importer?.optionalDependencies?.[name];
    return locked === undefined ? [] : [locked.version];
  });

/**
 * The stage's direct dependencies as the repository locks them. Without these, pnpm resolves the
 * stage afresh and takes the highest locked version in each range, not the one locked there.
 */
function lockStageDependencies(
  repository: Lockfile,
  dependencies: Readonly<Record<string, string>> | undefined,
  folders: ReadonlyArray<string>,
) {
  return Object.fromEntries(
    Object.entries(dependencies ?? {}).flatMap(([name, specifier]) => {
      // A platform package the stage adds by hand has no entry of its own in these folders.
      const version =
        lockedVersions(repository, folders, name)[0] ??
        (`${name}@${specifier}` in repository.snapshots ? specifier : undefined);
      return version === undefined ? [] : [[name, { specifier, version }]];
    }),
  );
}

/** What a stage's lockfile resolves differently from the repository's; empty when nothing does. */
export function findLockfileDrift(
  repository: Lockfile,
  stage: Lockfile,
  /** The workspace folders whose dependencies the stage installs. */
  folders: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const differences: Array<string> = [];
  for (const [key, { resolution }] of Object.entries(stage.packages)) {
    const locked = repository.packages[key]?.resolution;
    if (locked === undefined) differences.push(`${key} is not locked`);
    else if (locked.integrity !== resolution.integrity || locked.tarball !== resolution.tarball) {
      differences.push(`${key} has another content hash`);
    }
  }

  const lockedEdges = dependencyVersions(repository);
  for (const [edge, versions] of dependencyVersions(stage)) {
    for (const version of versions) {
      if (!lockedEdges.get(edge)?.has(version)) {
        differences.push(`${edge} resolves to ${version}`);
      }
    }
  }

  for (const importer of Object.values(stage.importers)) {
    for (const [name, { version }] of Object.entries({
      ...importer.dependencies,
      ...importer.devDependencies,
      ...importer.optionalDependencies,
    })) {
      const locked = lockedVersions(repository, folders, name).map(withoutSuffix);
      // A platform package the stage adds by hand has no entry of its own in these folders.
      if (locked.length > 0 && !locked.includes(withoutSuffix(version))) {
        differences.push(`${name} resolves to ${withoutSuffix(version)}`);
      }
    }
  }
  return differences;
}

const readLockfile = Effect.fn("readLockfile")(function* (lockfilePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const source = yield* fs.readFileString(lockfilePath);
  // The first document only pins pnpm itself.
  return yield* decodeDocument(parseAllDocuments(source).at(-1)?.toJS()).pipe(
    Effect.flatMap((document) =>
      decodeLockfile(document).pipe(Effect.map((lock) => ({ document, lock }))),
    ),
    Effect.mapError((cause) => new StageLockfileUnreadableError({ lockfilePath, cause })),
  );
});

/**
 * Installs a stage's production dependencies at the versions of the repository's lockfile, and
 * fails on any difference. The stage already holds its package.json, pnpm-workspace.yaml and patches.
 */
export const installStageDependencies = Effect.fn("installStageDependencies")(function* <
  E,
  R,
>(input: {
  readonly repoRoot: string;
  readonly stageDir: string;
  readonly folders: ReadonlyArray<string>;
  readonly label: string;
  readonly run: (command: ChildProcess.StandardCommand, label: string) => Effect.Effect<void, E, R>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const env = withoutSigningVariables(yield* HostProcess.Environment);
  const repositoryLockfile = path.join(input.repoRoot, LOCKFILE);
  const stageLockfile = path.join(input.stageDir, LOCKFILE);
  const vp = Effect.fn("installStageDependencies.vp")(function* (args: ReadonlyArray<string>) {
    const command = yield* resolveSpawnCommand("vp", args, { env });
    yield* input.run(
      ChildProcess.make(command.command, command.args, {
        cwd: input.stageDir,
        env,
        shell: command.shell,
      }),
      `vp ${args.join(" ")} (${input.label})`,
    );
  });

  const repository = yield* readLockfile(repositoryLockfile);
  const manifest = yield* decodeManifest(
    yield* fs.readFileString(path.join(input.stageDir, "package.json")),
  );
  const locked = (dependencies: typeof manifest.dependencies) =>
    lockStageDependencies(repository.lock, dependencies, input.folders);
  const importers = {
    ".": {
      dependencies: locked(manifest.dependencies),
      devDependencies: locked(manifest.devDependencies),
    },
  };
  // Without the document that pins pnpm, a leading `---` would make pnpm ignore the whole file.
  yield* fs.writeFileString(
    stageLockfile,
    stringify(
      { ...repository.document, importers },
      { lineWidth: 0, aliasDuplicateObjects: false },
    ),
  );
  yield* vp(TRIM_LOCKFILE_ARGS);
  const differences = findLockfileDrift(
    repository.lock,
    (yield* readLockfile(stageLockfile)).lock,
    input.folders,
  );
  if (differences.length > 0) return yield* new StageLockfileDriftError({ differences });
  yield* vp(INSTALL_ARGS);
});
