// @effect-diagnostics nodeBuiltinImport:off - Effect has no incremental digest.
/**
 * The agents bots run, from their publishers: which release, and its files, checked before
 * anything starts them. The bots never run the owner's own copies, often in the owner's home.
 */
import * as NodeCrypto from "node:crypto";

import { ProviderDriverKind } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ProcessRunner from "../processRunner.ts";
import {
  hasUnsafeEntries,
  lookupUpstreamCodex,
  pinnedCodexRelease,
} from "../provider/CodexInstallation.ts";
import * as ModelManifest from "../provider/ModelManifest.ts";
import { AGENT_PROGRAMS, type BotsAgent, onWindows } from "./scripts.ts";

export const BOTS_AGENT_NAMES: Readonly<Record<BotsAgent, string>> = {
  claude: "Claude Code",
  codex: "Codex",
};
export const AGENT_DRIVERS: Readonly<Record<BotsAgent, ProviderDriverKind>> = {
  claude: ProviderDriverKind.make("claudeAgent"),
  codex: ProviderDriverKind.make("codex"),
};
export const BOTS_AGENT_LIST: ReadonlyArray<BotsAgent> = ["claude", "codex"];

const CLAUDE_RELEASES_URL = "https://downloads.claude.ai/claude-code-releases";
const LOOKUP_TIMEOUT = "30 seconds";
/** A download without a new byte for this long has ended. */
const STALLED_AFTER = "1 minute";
// Windows' own: Git's, which may come first, takes the drive of a path for a machine's name.
const TAR = onWindows ? "C:\\Windows\\System32\\tar.exe" : "tar";
/** Where a publisher gives no size. */
const MAX_BYTES = 1024 * 1024 * 1024;

const Version = Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+$/u));
const decodeVersion = Schema.decodeEffect(Version);
const decodeClaudeManifest = Schema.decodeUnknownEffect(
  Schema.Struct({
    version: Version,
    platforms: Schema.Record(
      Schema.String,
      Schema.Struct({
        binary: Schema.Literals(["claude", "claude.exe"]),
        checksum: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)),
        size: Schema.Number,
      }),
    ),
  }),
);

export interface AgentRelease {
  readonly agent: BotsAgent;
  readonly version: string;
  readonly url: string;
  readonly sha256: string;
  /** Null where the publisher gives none. */
  readonly bytes: number | null;
}

export class AgentReleaseError extends Schema.TaggedError<AgentReleaseError>()(
  "AgentReleaseError",
  { reason: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.reason;
  }
}
const isReleaseError = Schema.is(AgentReleaseError);

const get = Effect.fn("protect.get")(function* (url: string) {
  const http = yield* HttpClient.HttpClient;
  return yield* http
    .execute(HttpClientRequest.get(url))
    .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
});

const claudeRelease = Effect.fn("protect.claudeRelease")(function* (
  target: string,
  isSupported: (version: string) => Effect.Effect<boolean>,
) {
  // `stable` is some days older: taken when Yunoo can't run the latest one yet.
  for (const channel of ["latest", "stable"]) {
    const named = yield* (yield* get(`${CLAUDE_RELEASES_URL}/${channel}`)).text;
    const version = yield* decodeVersion(named.trim());
    if (!(yield* isSupported(version))) continue;
    const manifest = yield* (yield* get(
      `${CLAUDE_RELEASES_URL}/${version}/manifest.json`,
    )).json.pipe(Effect.flatMap(decodeClaudeManifest));
    const file = manifest.platforms[target];
    if (manifest.version !== version || file === undefined) return null;
    const url = `${CLAUDE_RELEASES_URL}/${version}/${target}/${file.binary}`;
    return { version, url, sha256: file.checksum, bytes: file.size };
  }
  return null;
});

const codexRelease = Effect.fn("protect.codexRelease")(function* (
  target: string,
  isSupported: (version: string) => Effect.Effect<boolean>,
) {
  const release = (yield* lookupUpstreamCodex(target, isSupported)) ?? pinnedCodexRelease(target);
  if (release === null) return null;
  const { version, url, sha256, archiveBytes } = release;
  return { version, url, sha256, bytes: archiveBytes };
});

/** The newest release of `agent` for this machine that `manifest` says Yunoo supports. */
export const lookupRelease = Effect.fn("protect.lookupRelease")(function* (
  agent: BotsAgent,
  target: string,
  manifest: ModelManifest.ModelManifestData = ModelManifest.BUNDLED_MODEL_MANIFEST,
) {
  const name = BOTS_AGENT_NAMES[agent];
  const isSupported = (version: string) =>
    Effect.succeed(
      ModelManifest.providerCompatibility(manifest, AGENT_DRIVERS[agent], version)?.status ===
        "supported",
    );
  const found = yield* (agent === "claude" ? claudeRelease : codexRelease)(
    target,
    isSupported,
  ).pipe(
    Effect.timeout(LOOKUP_TIMEOUT),
    Effect.mapError(
      (cause) =>
        new AgentReleaseError({
          reason:
            cause._tag === "SchemaError"
              ? `The list of ${name}'s releases doesn't read: its publisher may have changed it.`
              : `Could not look up ${name} for the bots. Check this machine's internet connection.`,
          cause,
        }),
    ),
  );
  if (found === null) {
    return yield* new AgentReleaseError({
      reason: `No release of ${name} for this machine works with this version of Yunoo.`,
    });
  }
  const release: AgentRelease = { agent, ...found };
  return release;
});

/**
 * Downloads `release` into the existing folder `into` as `<agent>/<version>/…`, once its size and
 * SHA-256 are the publisher's. Nothing starts it here.
 */
export const stageRelease = Effect.fn("protect.stageRelease")(
  function* (release: AgentRelease, into: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const runner = yield* ProcessRunner.ProcessRunner;
    const name = BOTS_AGENT_NAMES[release.agent];
    const failed = (reason: string) => new AgentReleaseError({ reason });
    const folder = path.join(into, release.agent, release.version);
    const file = path.join(into, `${release.agent}.download`);
    yield* fs.makeDirectory(folder, { recursive: true });
    const hash = NodeCrypto.createHash("sha256");
    const most = release.bytes ?? MAX_BYTES;
    let bytes = 0;
    yield* (yield* get(release.url)).stream.pipe(
      Stream.timeoutOrElse({
        duration: STALLED_AFTER,
        orElse: () => Stream.fail(failed(`The download of ${name} stopped halfway.`)),
      }),
      Stream.tap((chunk) => {
        bytes += chunk.byteLength;
        if (bytes > most) return Effect.fail(failed(`The download of ${name} is too large.`));
        hash.update(chunk);
        return Effect.void;
      }),
      Stream.run(fs.sink(file, { flag: "wx", mode: 0o600 })),
    );
    if (
      (release.bytes !== null && bytes !== release.bytes) ||
      hash.digest("hex") !== release.sha256
    ) {
      return yield* failed(`The download of ${name} is not the file its publisher announced.`);
    }
    if (release.agent === "claude") {
      yield* fs.rename(file, path.join(folder, AGENT_PROGRAMS.claude));
      yield* fs.chmod(path.join(folder, AGENT_PROGRAMS.claude), 0o755);
      return;
    }
    const tar = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
      const result = yield* runner.run({ command: TAR, args, timeout: "10 minutes" });
      if (result.code !== 0) return yield* failed(`Could not unpack ${name}.`);
      return result.stdout.trim().split("\n");
    });
    if (hasUnsafeEntries(yield* tar(["-tzf", file]), yield* tar(["-tvzf", file]))) {
      return yield* failed(`The archive of ${name} holds unsafe entries.`);
    }
    yield* tar(["--no-same-owner", "-xzf", file, "-C", folder]);
    yield* fs.remove(file);
    if (!(yield* fs.exists(path.join(folder, AGENT_PROGRAMS.codex)))) {
      return yield* failed(`The archive of ${name} doesn't hold its program.`);
    }
  },
  (effect, release) =>
    effect.pipe(
      Effect.mapError((cause) =>
        isReleaseError(cause)
          ? cause
          : new AgentReleaseError({
              reason: `Could not download ${BOTS_AGENT_NAMES[release.agent]} for the bots: ${cause.message}`,
              cause,
            }),
      ),
    ),
);
