// Decides what a release sends to phones: a build, an update or nothing
// (docs/operations/03_release.md#build-update-or-nothing).
import * as Schema from "effect/Schema";
import { parseAllDocuments } from "yaml";

export const MobileReleaseRequest = Schema.Literals(["auto", "build", "update", "rollback"]);
export type MobileReleaseRequest = typeof MobileReleaseRequest.Type;

/** What testers' phones received, newest first; the last entry is the build itself. */
const SentVersion = Schema.Struct({
  version: Schema.String,
  commit: Schema.String,
  /** The EAS update group, or null for a build. */
  updateGroup: Schema.NullOr(Schema.String),
});

/** The marker each successful run leaves for a platform. */
export const MobileSent = Schema.Struct({
  /** The runtime version of the last build sent. Null for a build made before updates existed. */
  runtimeVersion: Schema.NullOr(Schema.String),
  /** The newest commit released, whether or not anything was sent for it. */
  released: Schema.String,
  /** The last update was taken back, so its version must not send it again by itself. */
  rolledBack: Schema.Boolean,
  sent: Schema.Array(SentVersion),
});
export type MobileSent = typeof MobileSent.Type;

export type LastSent =
  | { readonly known: true; readonly state: MobileSent }
  | { readonly known: false; readonly reason: string };

export interface PlanInput {
  readonly request: MobileReleaseRequest;
  readonly version: string;
  readonly commit: string;
  readonly runtimeVersion: string;
  readonly last: LastSent;
  /** Where this commit stands from the newest one released. Null when nothing is known. */
  readonly order: "newer" | "same" | "other" | null;
  /** Whether what the phone runs changed since the last thing sent. */
  readonly phoneChanged: boolean;
  /** The same since the newest commit released, which differs once an update was taken back. */
  readonly changedSinceReleased: boolean;
}

export const MobileReleasePlan = Schema.Struct({
  action: Schema.Literals(["none", "build", "update", "rollback"]),
  reason: Schema.String,
  /** The group to publish again on a rollback, or null to return to what the build holds. */
  rollbackGroup: Schema.NullOr(Schema.String),
  /** Send the update only if the newest store build of all can run it. */
  onNewestBuildOnly: Schema.Boolean,
  /** The marker to record once the action succeeded; an update's group is filled in then. */
  next: MobileSent,
});
export type MobileReleasePlan = typeof MobileReleasePlan.Type;

export type PlanResult =
  | { readonly ok: true; readonly plan: MobileReleasePlan }
  | { readonly ok: false; readonly error: string };

const KEPT_UPDATES = 9;
const short = (commit: string) => commit.slice(0, 9);
const stop = (error: string): PlanResult => ({ ok: false, error });

export function planMobileRelease(input: PlanInput): PlanResult {
  const { commit, last, request, runtimeVersion, version } = input;
  const state = last.known ? last.state : null;
  const entry = { version, commit, updateGroup: null };
  const dispatch = (action: MobileReleaseRequest) =>
    `gh workflow run release-mobile.yml --ref v${version} -f version=${version} -f action=${action}`;

  const build = (reason: string): PlanResult => ({
    ok: true,
    plan: {
      action: "build",
      reason,
      rollbackGroup: null,
      onNewestBuildOnly: false,
      next: { runtimeVersion, released: commit, rolledBack: false, sent: [entry] },
    },
  });
  const update = (reason: string): PlanResult => {
    // The builds and updates of another native app cannot be returned to.
    const sameNative = state?.runtimeVersion === runtimeVersion;
    // Sending a version again replaces it: listed twice, taking it back would send it once more.
    const sent = (sameNative ? state.sent : []).filter(
      (earlier) => earlier.updateGroup === null || earlier.commit !== commit,
    );
    return {
      ok: true,
      plan: {
        action: "update",
        reason,
        rollbackGroup: null,
        // The marker names another native app, or none: phones have the newest build at best.
        onNewestBuildOnly: !sameNative,
        next: {
          runtimeVersion,
          released: commit,
          rolledBack: false,
          sent: [entry, ...sent.slice(0, -1).slice(0, KEPT_UPDATES - 1), ...sent.slice(-1)],
        },
      },
    };
  };

  if (request === "rollback") {
    if (state === null) {
      return stop(
        `Nothing was taken back: ${last.known ? "" : last.reason} Publish the previous group by hand with eas update:republish, from expo.dev's list of updates.`,
      );
    }
    const [current, previous] = state.sent;
    if (current === undefined || current.updateGroup === null) {
      return stop(
        "Nothing was taken back: the last thing sent is a build, not an update. Release a fixed version instead.",
      );
    }
    if (current.version !== version) {
      return stop(
        `Nothing was taken back: the update phones run is v${current.version}, not v${version}. To take that one back, dispatch from its tag v${current.version}.`,
      );
    }
    const target = previous?.updateGroup ?? null;
    return {
      ok: true,
      plan: {
        action: "rollback",
        reason:
          previous === undefined
            ? "back to what the installed build holds"
            : target === null
              ? `back to v${previous.version}, held by the installed build`
              : `back to the update of v${previous.version}`,
        rollbackGroup: target,
        onNewestBuildOnly: false,
        next: { ...state, rolledBack: true, sent: state.sent.slice(1) },
      },
    };
  }

  if (state !== null && input.order === "other") {
    return stop(
      `Nothing was sent: v${version} (${short(commit)}) does not contain ${short(state.released)}, the last version released to phones. Phones never go back to an older version this way. To take an update back, use action=rollback.`,
    );
  }
  if (request === "build") return build("asked for with action=build");
  // The send step stops it when the phones' build cannot run it.
  if (request === "update") return update("asked for with action=update");

  if (state === null) {
    return stop(
      `Nothing was sent: ${last.known ? "" : last.reason} So this run cannot tell whether phones need a build, and it does not spend one on a guess. If the newest store build has this runtime version (${runtimeVersion}) and reached the testers, run: ${dispatch("update")} . Otherwise run: ${dispatch("build")}`,
    );
  }
  if (state.runtimeVersion === null) {
    return build("the last build sent cannot receive updates");
  }
  if (state.runtimeVersion !== runtimeVersion) {
    return build("the native app changed since the last build sent");
  }
  const nothing = (reason: string, rolledBack: boolean): PlanResult => ({
    ok: true,
    plan: {
      action: "none",
      reason,
      rollbackGroup: null,
      onNewestBuildOnly: false,
      next: { ...state, released: commit, rolledBack },
    },
  });
  // The commit released last still holds what was taken back.
  if (state.rolledBack && !input.changedSinceReleased) {
    return nothing("nothing the phone runs changed since the update that was taken back", true);
  }
  return input.phoneChanged
    ? update("only JavaScript, text or images changed since the last send")
    : nothing("nothing the phone runs changed since the last send", false);
}

const Dependencies = Schema.optionalKey(
  Schema.Record(Schema.String, Schema.Struct({ version: Schema.String })),
);
const Snapshot = Schema.NullOr(
  Schema.Struct({
    dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  }),
);
const Lockfile = Schema.Struct({
  importers: Schema.Record(
    Schema.String,
    Schema.Struct({ dependencies: Dependencies, optionalDependencies: Dependencies }),
  ),
  packages: Schema.Record(
    Schema.String,
    Schema.Struct({
      resolution: Schema.Struct({ integrity: Schema.optionalKey(Schema.String) }),
    }),
  ),
  snapshots: Schema.Record(Schema.String, Snapshot),
});

const decodeLockfile = Schema.decodeUnknownSync(Lockfile);

export interface PhoneSources {
  /** The workspace folders the app takes code from. */
  readonly folders: ReadonlyArray<string>;
  /** Every npm package it can reach, with version, patch and content hash. */
  readonly packages: ReadonlyArray<string>;
}

const resolveLink = (from: string, link: string): string => {
  const parts = from.split("/");
  for (const part of link.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
};

/** What apps/mobile depends on, read from pnpm-lock.yaml. */
export function phoneSources(lockfile: string): PhoneSources {
  // The first document only pins pnpm itself.
  const document = parseAllDocuments(lockfile).at(-1);
  const lock = decodeLockfile(document?.toJS());
  const folders = new Set<string>();
  const packages = new Set<string>();
  const visit = (from: string | null, name: string, version: string): void => {
    if (from !== null && version.startsWith("link:")) {
      visitFolder(resolveLink(from, version.slice("link:".length)));
      return;
    }
    // An npm alias already names its package in the version.
    const key = `${name}@${version}` in lock.snapshots ? `${name}@${version}` : version;
    const snapshot = lock.snapshots[key];
    if (snapshot === undefined)
      throw new Error(`pnpm-lock.yaml has no entry for ${name}@${version}`);
    if (packages.has(key)) return;
    packages.add(key);
    for (const dependencies of [snapshot?.dependencies, snapshot?.optionalDependencies]) {
      for (const [child, childVersion] of Object.entries(dependencies ?? {})) {
        visit(null, child, childVersion);
      }
    }
  };
  const visitFolder = (folder: string): void => {
    if (folders.has(folder)) return;
    folders.add(folder);
    const importer = lock.importers[folder];
    if (importer === undefined) throw new Error(`pnpm-lock.yaml has no workspace ${folder}`);
    for (const dependencies of [importer.dependencies, importer.optionalDependencies]) {
      for (const [name, { version }] of Object.entries(dependencies ?? {})) {
        visit(folder, name, version);
      }
    }
  };
  visitFolder("apps/mobile");
  // The rest of a key repeats the peers, which are visited too: another workspace can change it.
  const identity = (key: string): string => {
    const name = key.split("(", 1)[0]!;
    const patch = /\(patch_hash=[0-9a-f]+\)/.exec(key)?.[0] ?? "";
    return `${name}${patch} ${lock.packages[name]?.resolution.integrity ?? ""}`;
  };
  return {
    folders: [...folders].toSorted(),
    packages: [...new Set([...packages].map(identity))].toSorted(),
  };
}

// Outside the workspace folders: the licenses screen is generated from these three.
const OTHER_PHONE_FILES = [
  "LICENSE",
  "scripts/lib/third-party-licenses.ts",
  "third-party-licenses.config.json",
];
const NEVER_ON_THE_PHONE =
  /\.(?:test|spec)\.tsx?$|\.md$|(?:^|\/)(?:test|tests|__fixtures__|stored-formats)\/|^apps\/mobile\/(?:eas\.json|fingerprint\.config\.js|\.fingerprintignore)$/;

/** The changed files, and whether changed npm packages, that can alter what the phone runs. */
export function phoneChanges(
  changedFiles: ReadonlyArray<string>,
  before: PhoneSources,
  after: PhoneSources,
): ReadonlyArray<string> {
  const folders = new Set([...before.folders, ...after.folders]);
  const files = changedFiles.filter(
    (file) =>
      !NEVER_ON_THE_PHONE.test(file) &&
      (OTHER_PHONE_FILES.includes(file) ||
        [...folders].some((folder) => file.startsWith(`${folder}/`))),
  );
  const samePackages = before.packages.join("\n") === after.packages.join("\n");
  return samePackages ? files : [...files, "pnpm-lock.yaml"];
}
