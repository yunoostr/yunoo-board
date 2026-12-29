// @effect-diagnostics nodeBuiltinImport:off - Hashes with node:crypto.
import * as NodeCrypto from "node:crypto";

import * as Schema from "effect/Schema";

const HashedFile = Schema.Struct({
  path: Schema.String,
  hash: Schema.String,
});
type HashedTree = typeof HashedFile.Type & {
  readonly children?: ReadonlyArray<HashedTree | null> | undefined;
};
const HashedTree = Schema.Struct({
  ...HashedFile.fields,
  children: Schema.optional(
    Schema.Array(Schema.NullOr(Schema.suspend((): Schema.Codec<HashedTree> => HashedTree))),
  ),
});

const reasons = Schema.Array(Schema.String);
const hash = Schema.NullOr(Schema.String);
const tree = {
  filePath: Schema.String,
  overrideHashKey: Schema.optional(Schema.String),
  reasons,
  hash,
  debugInfo: Schema.optional(HashedTree),
};

/** What Expo hashed, as `createFingerprintAsync` returns it with `debug: true`. */
export const FingerprintSource = Schema.Union([
  Schema.Struct({ type: Schema.Literal("file"), ...tree }),
  Schema.Struct({ type: Schema.Literal("dir"), ...tree }),
  Schema.Struct({ type: Schema.Literal("contents"), id: Schema.String, reasons, hash }),
  Schema.Struct({
    type: Schema.Literal("package"),
    name: Schema.String,
    version: Schema.String,
    reasons,
    hash,
  }),
]);
export type FingerprintSource = typeof FingerprintSource.Type;

// pnpm names this folder after the package's peers, TypeScript's version included, which no build
// reads. Expo hashes the path of every file, so another TypeScript would ask for a new build.
const withoutPnpmFolder = (path: string): string =>
  path.replaceAll(/(^|\/)node_modules\/\.pnpm\/[^/]+\//g, "$1");

const files = (node: HashedTree): ReadonlyArray<string> =>
  node.children === undefined
    ? [`file ${withoutPnpmFolder(node.path)} ${node.hash}`]
    : node.children.flatMap((child) => (child === null ? [] : files(child)));

const otherPlatform = { ios: "androidOnly", android: "iosOnly" } as const;

/**
 * One hash for everything native, from the contents Expo read and where each file sits in its
 * package. `patches` holds the hash of each pnpm patch by `name@version`: Expo hashes only the name
 * and version of a package whose config plugin runs.
 */
export function runtimeVersionHash(
  platform: "ios" | "android",
  sources: ReadonlyArray<FingerprintSource>,
  patches: ReadonlyMap<string, string>,
): string {
  const lines = sources.flatMap((source): ReadonlyArray<string> => {
    if (source.hash === null || source.reasons.every((why) => why === otherPlatform[platform])) {
      return [];
    }
    switch (source.type) {
      case "contents":
        return [`contents ${source.id} ${source.hash}`];
      case "package": {
        const name = `${source.name}@${source.version}`;
        return [`package ${name} ${patches.get(name) ?? ""}`];
      }
      case "file":
      case "dir":
        if (source.overrideHashKey !== undefined) {
          return [`file ${source.overrideHashKey} ${source.hash}`];
        }
        if (source.debugInfo === undefined) {
          throw new Error(`Expo did not list the files of ${source.filePath}.`);
        }
        return files(source.debugInfo);
    }
  });
  if (lines.length === 0) throw new Error("Expo hashed nothing.");
  const hasher = NodeCrypto.createHash("sha1");
  for (const line of [...new Set(lines)].toSorted()) hasher.update(`${line}\n`);
  return hasher.digest("hex");
}
