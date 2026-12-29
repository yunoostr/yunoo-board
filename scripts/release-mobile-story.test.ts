// @effect-diagnostics nodeBuiltinImport:off - Replays releases with the real scripts, a fake eas and a fake gh.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { afterEach, vi } from "vite-plus/test";

import type { MobileReleaseRequest } from "./lib/mobile-release-plan.ts";
import { plan, record } from "./release-mobile-plan.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const workflow = NodeFS.readFileSync(
  NodePath.join(repoRoot, ".github/workflows/release-mobile.yml"),
  "utf8",
);
const stepScript = (name: string): string => {
  const [, step = ""] = workflow.split(`      - name: ${name}\n`);
  const [, run = ""] = step.split("\n\n")[0]!.split(/^ {8}run: (?:\|\n)?/m);
  if (run === "") throw new Error(`release-mobile.yml has no script in "${name}"`);
  return run.replaceAll(/^ {10}/gm, "").replaceAll("${{ matrix.store }}", "TestFlight");
};

// EAS and the store: one line of $FAKE_ROOT/events per build, submission and update, oldest first.
// FAKE_FAIL=submit or update makes eas fail after it sent.
const fakeVp = `#!/usr/bin/env bash
set -euo pipefail
[[ $1 == exec ]] || exit 2
shift
events="$FAKE_ROOT/events"
if [[ $1 == expo ]]; then jq -nc '{runtimeVersion: env.YUNOO_MOBILE_RUNTIME_VERSION}'; exit; fi
[[ $1 == eas ]] || exit 2
shift
command="$1"
shift
declare -A flag=()
while (($#)); do
  if [[ $1 == --* && $# -gt 1 && $2 != --* ]]; then flag[\${1#--}]="$2"; shift; fi
  shift
done
number=$(($(wc -l < "$events") + 1))
id="$(printf '%08d-0000-4000-8000-000000000000' "$number")"
group="$(printf '%08d-0000-4000-8000-111111111111' "$number")"
publish() {
  jq -nc --arg id "$id" --arg group "$group" --arg runtime "$1" --argjson commit "$2" \\
    '{kind: "update", $id, $group, $runtime, $commit}' >> "$events"
  [[ \${FAKE_FAIL:-} != update ]] || exit 1
  jq -nc --arg id "$id" --arg group "$group" --arg runtime "$1" \\
    '[{$id, $group, platform: "ios", runtimeVersion: $runtime}]'
}
case $command in
  build:list)
    jq -sc --arg runtime "\${flag[runtime-version]:-}" --argjson limit "\${flag[limit]}" \\
      'map(select(.kind == "build" and ($runtime == "" or .runtime == $runtime))) | reverse | .[:$limit]' "$events" ;;
  build)
    jq -nc --arg id "$id" --arg message "\${flag[message]}" \\
      '{kind: "build", $id, $message, status: "FINISHED", runtime: env.RUNTIME_VERSION, appVersion: env.VERSION, commit: env.GITHUB_SHA}' >> "$events"
    jq -nc --arg id "$id" '[{$id}]' ;;
  submit)
    jq -nc --arg id "\${flag[id]}" '{kind: "submit", $id}' >> "$events"
    [[ \${FAKE_FAIL:-} != submit ]] ;;
  update) publish "$RUNTIME_VERSION" "\\"$GITHUB_SHA\\"" ;;
  update:republish)
    old="$(jq -c --arg group "\${flag[group]}" 'select(.group == $group)' "$events")"
    publish "$(jq -r .runtime <<< "$old")" "$(jq .commit <<< "$old")" ;;
  update:roll-back-to-embedded) publish "\${flag[runtime-version]}" null ;;
  *) exit 3 ;;
esac
`;
// As in release-mobile-plan.test.ts.
const fakeGh = `#!/usr/bin/env bash
if [[ $1 == api ]]; then cat "$FAKE_ROOT/$(tr '/?&=.' '_____' <<< "$2").json"; exit; fi
[[ "$1 $2" == "run download" ]] || exit 2
cp "$FAKE_ROOT/marker-$3" "\${@: -1}/sent.json"
`;

/** What a version holds: the phone's code, its native code, the server's code and TypeScript. */
interface Contents {
  readonly js: string;
  readonly native: string;
  readonly server: string;
  readonly typescript: string;
}
interface Version extends Contents {
  readonly commit: string;
}
interface Event {
  readonly kind: "build" | "submit" | "update";
  readonly id: string;
  readonly runtime?: string;
  readonly commit?: string | null;
}
type Failure = "submit" | "update" | "record";

const roots: Array<string> = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

const lockfile = (typescript: string) => `lockfileVersion: '9.0'
importers:
  apps/mobile:
    dependencies:
      expo: { specifier: 57.0.4, version: 57.0.4(typescript@${typescript}) }
packages:
  expo@57.0.4: { resolution: { integrity: sha512-expo } }
  typescript@${typescript}: { resolution: { integrity: sha512-${typescript} } }
snapshots:
  expo@57.0.4(typescript@${typescript}): { optionalDependencies: { typescript: ${typescript} } }
  typescript@${typescript}: {}
`;

/** The runtime version's sources as Expo gives them: its own hash of a folder covers the paths. */
const expoSources = ({ native, typescript }: Contents) => {
  const path = `../../node_modules/.pnpm/expo@57.0.4_typescript@${typescript}/node_modules/expo/ios`;
  const hash = `${path} ${native}`;
  const debugInfo = { path, hash, children: [{ path: `${path}/App.swift`, hash: native }] };
  return [{ type: "dir", filePath: path, reasons: ["expoAutolinkingIos"], hash, debugInfo }];
};

const world = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-mobile-story-"));
  roots.push(root);
  const file = (name: string) => NodePath.join(root, name);
  const repository = file("repository");
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const realGit = NodeChildProcess.execFileSync("bash", ["-c", "command -v git"], {
    encoding: "utf8",
  }).trim();
  const git = (...args: ReadonlyArray<string>) =>
    NodeChildProcess.execFileSync(
      realGit,
      ["-c", "user.name=t", "-c", "user.email=t@example.test", "-C", repository, ...args],
      { encoding: "utf8", env: environment },
    ).trim();
  const executable = (name: string, text: string) =>
    NodeFS.writeFileSync(file(name), text, { mode: 0o755 });
  executable("vp", fakeVp);
  executable("gh", fakeGh);
  // The checkout already holds every commit, so there is nothing to fetch.
  executable(
    "git",
    `#!/usr/bin/env bash\n[[ $1 != fetch ]] || exit 0\nunset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE\nexec "${realGit}" -C "${repository}" "$@"\n`,
  );
  executable("node", `#!/usr/bin/env bash\necho "SOURCES=$(cat "${file("sources")}")"\n`);
  NodeFS.writeFileSync(file("events"), "");
  NodeFS.mkdirSync(repository);
  git("init", "--quiet", "--initial-branch=main");

  const versions = new Map<string, Version>();
  const markers: Array<{ readonly run: number; readonly created_at: string }> = [];
  let contents: Contents = { js: "js-0", native: "A", server: "server-0", typescript: "6.0.3" };
  let runs = 0;

  const tag = (version: string, change: Partial<Contents>) => {
    contents = { ...contents, ...change };
    const files = {
      "apps/mobile/src/App.tsx": contents.js,
      "apps/server/src/bin.ts": contents.server,
      "pnpm-lock.yaml": lockfile(contents.typescript),
    };
    for (const [path, text] of Object.entries(files)) {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(repository, path)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(repository, path), text);
    }
    git("add", "--all");
    git("commit", "--quiet", "--no-verify", "--no-gpg-sign", "--allow-empty", "-m", version);
    versions.set(version, { ...contents, commit: git("rev-parse", "HEAD") });
  };
  const versionOf = (version: string): Version => {
    const found = versions.get(version);
    if (found === undefined) throw new Error(`v${version} was never tagged`);
    return found;
  };

  const answerGitHub = (run: number, commit: string) => {
    const answer = (path: string, json: object) =>
      NodeFS.writeFileSync(
        file(`repos_o_r_${path.replace(/[/?&=.]/g, "_")}.json`),
        JSON.stringify(json),
      );
    answer(`actions/runs/${run}`, {
      id: run,
      path: ".github/workflows/release-mobile.yml",
      event: "release",
      head_sha: commit,
      head_branch: null,
    });
    answer("actions/workflows/release-mobile.yml/runs?per_page=30", { workflow_runs: [] });
    answer("actions/artifacts?name=mobile-sent-ios&per_page=100", {
      total_count: markers.length,
      artifacts: markers.map((marker) => ({
        name: "mobile-sent-ios",
        expired: false,
        created_at: marker.created_at,
        workflow_run: { id: marker.run },
      })),
    });
    const commits = [...versions.values()].map((version) => version.commit);
    for (const [from, base] of commits.entries()) {
      answer(`compare/${base}...main`, { status: "ahead" });
      const to = commits.indexOf(commit);
      const status = from === to ? "identical" : from < to ? "ahead" : "behind";
      answer(`compare/${base}...${commit}`, { status });
    }
  };

  const step = (name: string, env: Readonly<Record<string, string>>) => {
    const output = file("step-output");
    NodeFS.writeFileSync(output, "");
    const result = NodeChildProcess.spawnSync("bash", ["-e", "-c", stepScript(name)], {
      cwd: NodePath.join(repoRoot, "apps/mobile"),
      encoding: "utf8",
      env: {
        ...environment,
        PATH: `${root}${NodePath.delimiter}${process.env.PATH ?? ""}`,
        FAKE_ROOT: root,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: file("summary"),
        GITHUB_RUN_ID: String(runs),
        PLATFORM: "ios",
        ...env,
      },
    });
    const outputs: Partial<Record<string, string>> = Object.fromEntries(
      NodeFS.readFileSync(output, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
    return { ok: result.status === 0, text: `${result.stdout}${result.stderr}`, outputs };
  };

  /** One run of the mobile job for iOS, from the version's tag. */
  const run = Effect.fn(function* (
    version: string,
    request: MobileReleaseRequest = "auto",
    failure?: Failure,
  ) {
    runs += 1;
    const { commit, ...tagged } = versionOf(version);
    NodeFS.writeFileSync(file("sources"), JSON.stringify(expoSources(tagged)));
    answerGitHub(runs, commit);
    NodeFS.writeFileSync(file("output"), "");
    vi.stubEnv("PATH", `${root}${NodePath.delimiter}${environment.PATH ?? ""}`);
    vi.stubEnv("FAKE_ROOT", root);
    const planFile = file("plan.json");
    const config = { GITHUB_REPOSITORY: "o/r", GITHUB_SHA: commit, GITHUB_OUTPUT: file("output") };
    const stopped = yield* plan({ platform: "ios", request, version, out: planFile }).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: config })),
      Effect.provideService(HostProcess.ExecutablePath, file("node")),
      Effect.as(null),
      Effect.catchTags({ MobileReleaseStopped: ({ message }) => Effect.succeed(message) }),
    );
    vi.unstubAllEnvs();
    if (stopped !== null) return { action: "stopped", text: stopped };

    const planned: Partial<Record<string, string>> = Object.fromEntries(
      [...NodeFS.readFileSync(file("output"), "utf8").matchAll(/^([a-z-]+)=(.*)$/gm)].map(
        ([, name, value]) => [name, value],
      ),
    );
    const action = planned.action ?? "";
    const runtime = planned["runtime-version"] ?? "";
    const env = {
      VERSION: version,
      REQUEST: request,
      GITHUB_SHA: commit,
      FAKE_FAIL: failure ?? "",
    };
    const report = (ids: Readonly<Record<string, string | undefined>>, text: string) => {
      const known = Object.entries(ids).map(([name, value]) => [name, value ?? ""]);
      const { text: reported } = step("Report mobile failure", {
        ...env,
        ...Object.fromEntries(known),
      });
      return { action: "failed", text: `${text}${reported}` };
    };
    let ids: Readonly<Record<string, string | undefined>> = {};
    if (action === "build") {
      const suffix = request === "build" ? `-${runs}` : "";
      const built = step("Build on EAS", {
        ...env,
        RUNTIME_VERSION: runtime,
        REQUESTED: String(request === "build"),
        BUILD_MARKER: `mobile-ios-${runtime}-${commit}${suffix}`,
      });
      const BUILD_ID = built.outputs.id;
      if (!built.ok) return report({ BUILD_ID }, built.text);
      const submitted = step("Submit to ${{ matrix.store }}", { ...env, BUILD_ID: BUILD_ID ?? "" });
      const SUBMIT_ATTEMPTED = submitted.outputs.attempted;
      if (!submitted.ok) return report({ BUILD_ID, SUBMIT_ATTEMPTED }, submitted.text);
      ids = { BUILD_ID, SUBMIT_ATTEMPTED, SUBMITTED: BUILD_ID };
    } else if (action !== "none") {
      const updated = step("Send or take back the update", {
        ...env,
        ACTION: action,
        RUNTIME_VERSION: runtime,
        YUNOO_MOBILE_RUNTIME_VERSION: runtime,
        ON_NEWEST_BUILD_ONLY: planned["on-newest-build-only"] ?? "",
        ROLLBACK_GROUP: planned["rollback-group"] ?? "",
        MESSAGE: `v${version} ${commit}`,
      });
      ids = {
        UPDATE_ID: updated.outputs.id,
        UPDATE_GROUP: updated.outputs.group,
        UPDATE_ATTEMPTED: updated.outputs.attempted,
      };
      if (!updated.ok) return report(ids, updated.text);
    }
    if (failure === "record") return report(ids, "");
    yield* record({
      plan: planFile,
      updateGroup: Option.fromNullishOr(ids.UPDATE_GROUP),
      out: file(`marker-${runs}`),
    });
    markers.push({ run: runs, created_at: `2027-01-01T00:00:${String(runs).padStart(2, "0")}Z` });
    return { action, text: "" };
  }, Effect.provide(NodeServices.layer));

  return {
    run,
    /** Tags a version with these changes and publishes its release. */
    publish: (version: string, change: Partial<Contents>, failure?: Failure) => {
      tag(version, change);
      return run(version, "auto", failure);
    },
    tag,
    /** What a phone that took the last store build and every update since runs. */
    phone: () => {
      const events: ReadonlyArray<Event> = NodeFS.readFileSync(file("events"), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      const installed = events.findLast((event) => event.kind === "submit")?.id;
      const at = events.findIndex((event) => event.kind === "build" && event.id === installed);
      const build = events[at];
      const update = events
        .slice(at)
        .findLast((event) => event.kind === "update" && event.runtime === build?.runtime);
      const holding = (commit: string | null | undefined) =>
        [...versions.values()].find((version) => version.commit === commit);
      const js = holding(update?.commit ?? build?.commit)?.js;
      return `${holding(build?.commit)?.native} ${js}`;
    },
    sends: () => NodeFS.readFileSync(file("events"), "utf8").split("\n").length - 1,
  };
};

/** A world where testers have 0.9.0, built with native app A. */
const started = Effect.fn(function* () {
  const story = world();
  story.tag("0.9.0", { js: "js-0" });
  const first = yield* story.run("0.9.0", "build");
  expect(first).toEqual({ action: "build", text: "" });
  expect(story.phone()).toBe("A js-0");
  return story;
});

it.effect("another TypeScript sends no build, another native file does", () =>
  Effect.gen(function* () {
    const story = yield* started();
    const typescript = yield* story.publish("0.9.1", { typescript: "6.0.4", js: "js-1" });
    expect(typescript.action).toBe("update");
    expect(story.phone()).toBe("A js-1");
    expect((yield* story.publish("0.10.0", { native: "B" })).action).toBe("build");
    expect(story.phone()).toBe("B js-1");
  }),
);

it.effect("a native change taken out again asks for a build, and that build works", () =>
  Effect.gen(function* () {
    const story = yield* started();
    yield* story.publish("0.10.0", { native: "B", js: "js-10" });
    const sends = story.sends();

    const published = yield* story.publish("0.11.0", { native: "A", js: "js-11" });
    expect(published.action).toBe("failed");
    expect(published.text).toContain("--ref v0.11.0 -f version=0.11.0 -f action=build");
    expect(published.text).not.toContain("action=update");
    const update = yield* story.run("0.11.0", "update");
    expect(update.action).toBe("failed");
    expect(update.text).toContain("--ref v0.11.0 -f version=0.11.0 -f action=build");
    expect(update.text).toContain("nothing new reached");
    expect(story.sends()).toBe(sends);
    expect(story.phone()).toBe("B js-10");

    expect((yield* story.run("0.11.0", "build")).action).toBe("build");
    expect(story.phone()).toBe("A js-11");
    expect((yield* story.publish("0.11.1", { js: "js-12" })).action).toBe("update");
    expect(story.phone()).toBe("A js-12");
  }),
);

it.effect("an update taken back stays back until the phone's code changes", () =>
  Effect.gen(function* () {
    const story = yield* started();
    yield* story.publish("0.9.1", { js: "js-1" });
    yield* story.publish("0.9.2", { js: "broken" });
    expect(story.phone()).toBe("A broken");
    expect((yield* story.run("0.9.2", "rollback")).action).toBe("rollback");
    expect(story.phone()).toBe("A js-1");

    // Two in a row: the first one must not forget that 0.9.2 was taken back.
    for (const version of ["0.9.3", "0.9.4"]) {
      const server = yield* story.publish(version, { server: version });
      expect(server.action).toBe("none");
    }
    expect((yield* story.run("0.9.4")).action).toBe("none");
    expect(story.phone()).toBe("A js-1");
    expect((yield* story.publish("0.9.5", { js: "fixed" })).action).toBe("update");
    expect(story.phone()).toBe("A fixed");
  }),
);

it.effect("the first update taken back does not come back either", () =>
  Effect.gen(function* () {
    const story = yield* started();
    yield* story.publish("0.9.1", { js: "broken" });
    yield* story.run("0.9.1", "rollback");
    expect((yield* story.publish("0.9.2", { server: "server-1" })).action).toBe("none");
    expect(story.phone()).toBe("A js-0");
  }),
);

it.effect("a build that reached testers without being recorded is recorded by an update", () =>
  Effect.gen(function* () {
    for (const failure of ["record", "submit"] as const) {
      const story = yield* started();
      const failed = yield* story.publish("0.10.0", { native: "B", js: "js-1" }, failure);
      expect(failed.action).toBe("failed");
      expect(failed.text).toContain("-f version=0.10.0 -f action=update");
      expect(failed.text).not.toContain("nothing new reached");
      expect((yield* story.run("0.10.0", "update")).action).toBe("update");
      expect(story.phone()).toBe("B js-1");
      expect((yield* story.publish("0.10.1", { js: "js-2" })).action).toBe("update");
      expect(story.phone()).toBe("B js-2");
    }
  }),
);

it.effect("the update of a version sent twice is taken back in one go", () =>
  Effect.gen(function* () {
    const story = yield* started();
    yield* story.publish("0.9.1", { js: "js-1" });
    // eas fails after it published: the run says so, and running it again is safe.
    const failed = yield* story.publish("0.9.2", { js: "js-2" }, "update");
    expect(failed.text).toContain("phones may already get the update");
    expect(failed.text).not.toContain("nothing new reached");
    expect((yield* story.run("0.9.2")).action).toBe("update");
    expect((yield* story.run("0.9.2", "update")).action).toBe("update");
    expect(story.phone()).toBe("A js-2");
    yield* story.run("0.9.2", "rollback");
    expect(story.phone()).toBe("A js-1");
  }),
);
