// @effect-diagnostics nodeBuiltinImport:off - Runs the real script against a fake gh.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";
import { afterEach, vi } from "vite-plus/test";

import type { MobileSent } from "./lib/mobile-release-plan.ts";
import { APP_CONFIG_ENVIRONMENT } from "./mobile-runtime-version.ts";
import { lastSent } from "./release-mobile-plan.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const workflowPath = ".github/workflows/release-mobile.yml";

// `gh api <path>` prints the file named after the path, `gh run download` copies marker-<run>.
const fakeGh = `#!/usr/bin/env bash
if [[ $1 == api ]]; then cat "$FAKE_ROOT/$(tr '/?&=.' '_____' <<< "$2").json"; exit; fi
[[ "$1 $2" == "run download" ]] || exit 2
cp "$FAKE_ROOT/marker-$3" "\${@: -1}/sent.json"
`;

type Run = { readonly path?: string; readonly event?: string; readonly status?: string };
type Artifact = { readonly run: number; readonly created_at: string; readonly expired?: boolean };

const roots: Array<string> = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

const state = (released: string): MobileSent => ({
  runtimeVersion: "native-1",
  released,
  rolledBack: false,
  sent: [{ version: "0.9.0", commit: released, updateGroup: null }],
});

const find = (options: {
  readonly runs: Readonly<Record<number, Run>>;
  readonly markers?: ReadonlyArray<Artifact>;
  readonly legacy?: ReadonlyArray<Artifact>;
}) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-mobile-plan-"));
  roots.push(root);
  const answer = (path: string, json: object) =>
    NodeFS.writeFileSync(
      NodePath.join(root, `repos_o_r_${path.replace(/[/?&=.]/g, "_")}.json`),
      JSON.stringify(json),
    );
  const artifacts = (name: string, list: ReadonlyArray<Artifact>) => ({
    total_count: list.length,
    artifacts: list.map(({ created_at, expired = false, run }) => ({
      name,
      expired,
      created_at,
      workflow_run: { id: run },
    })),
  });
  NodeFS.writeFileSync(NodePath.join(root, "gh"), fakeGh, { mode: 0o755 });
  answer(
    "actions/artifacts?name=mobile-sent-ios&per_page=100",
    artifacts("mobile-sent-ios", options.markers ?? []),
  );
  const runs = Object.entries(options.runs).map(([id, run]) => ({
    id: Number(id),
    path: run.path ?? workflowPath,
    event: run.event ?? "release",
    head_sha: `sha${id}`,
    head_branch: `v0.${id}.0`,
  }));
  answer("actions/workflows/release-mobile.yml/runs?per_page=30", { workflow_runs: runs });
  for (const run of runs) {
    answer(`actions/runs/${run.id}`, run);
    answer(`compare/${run.head_sha}...main`, { status: options.runs[run.id]?.status ?? "ahead" });
    const legacy = (options.legacy ?? []).filter((artifact) => artifact.run === run.id);
    answer(
      `actions/runs/${run.id}/artifacts?per_page=100`,
      artifacts(`build-mobile-ios-${"a".repeat(64)}`, legacy),
    );
    NodeFS.writeFileSync(
      NodePath.join(root, `marker-${run.id}`),
      JSON.stringify(state(run.head_sha)),
    );
  }
  vi.stubEnv("PATH", `${root}${NodePath.delimiter}${process.env.PATH ?? ""}`);
  vi.stubEnv("FAKE_ROOT", root);
  vi.stubEnv("GITHUB_REPOSITORY", "o/r");
  return lastSent("ios").pipe(Effect.provide(NodeServices.layer));
};

it.effect("reads the newest marker a release of main left", () =>
  Effect.gen(function* () {
    const last = yield* find({
      runs: {
        1: {},
        2: {},
        3: { event: "pull_request" },
        4: { status: "diverged" },
        5: { path: "x" },
      },
      markers: [
        { run: 1, created_at: "2027-01-01T00:00:00Z" },
        { run: 2, created_at: "2027-01-02T00:00:00Z" },
        { run: 3, created_at: "2027-01-03T00:00:00Z" },
        { run: 4, created_at: "2027-01-04T00:00:00Z" },
        { run: 5, created_at: "2027-01-05T00:00:00Z" },
      ],
    });
    expect(last).toEqual({ known: true, state: state("sha2") });
  }),
);

it.effect("takes 0.8.0's marker for a build without updates", () =>
  Effect.gen(function* () {
    const last = yield* find({
      runs: { 7: {}, 8: {} },
      legacy: [
        { run: 7, created_at: "2026-12-20T00:00:00Z" },
        { run: 8, created_at: "2026-12-29T00:00:00Z" },
      ],
    });
    expect(last).toEqual({
      known: true,
      state: {
        runtimeVersion: null,
        released: "sha8",
        rolledBack: false,
        sent: [{ version: "0.8.0", commit: "sha8", updateGroup: null }],
      },
    });
  }),
);

it.effect(
  "knows nothing when the newest marker expired, none exists or GitHub does not answer",
  () =>
    Effect.gen(function* () {
      const expired = yield* find({
        runs: { 1: {}, 2: {} },
        markers: [
          { run: 1, created_at: "2027-01-01T00:00:00Z" },
          { run: 2, created_at: "2027-01-02T00:00:00Z", expired: true },
        ],
      });
      expect(expired).toMatchObject({ known: false, reason: expect.stringContaining("expired") });
      expect(yield* find({ runs: { 1: {} } })).toMatchObject({ known: false });
      const missing = yield* find({
        runs: {},
        markers: [{ run: 9, created_at: "2027-01-02T00:00:00Z" }],
      });
      expect(missing).toMatchObject({
        known: false,
        reason: expect.stringContaining("could not be"),
      });
    }),
);

it("records an update only with its group", () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-mobile-plan-"));
  roots.push(root);
  const plan = NodePath.join(root, "plan.json");
  const out = NodePath.join(root, "sent.json");
  const plannedUpdate = {
    action: "update",
    reason: "",
    rollbackGroup: null,
    onNewestBuildOnly: false,
    next: state("sha1"),
  };
  NodeFS.writeFileSync(plan, JSON.stringify(plannedUpdate));
  const record = (group: string) =>
    NodeChildProcess.spawnSync(
      process.execPath,
      [
        "scripts/release-mobile-plan.ts",
        "record",
        "--plan",
        plan,
        "--update-group",
        group,
        "--out",
        out,
      ],
      { cwd: repoRoot, encoding: "utf8" },
    );
  const refused = record("");
  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain("::error::The update sent has no group id.");
  expect(NodeFS.existsSync(out)).toBe(false);
  expect(record("group-1").status).toBe(0);
  expect(JSON.parse(NodeFS.readFileSync(out, "utf8")).sent[0].updateGroup).toBe("group-1");
});

it("fixes every variable the app config reads, so no machine changes the runtime version", () => {
  const config = NodeFS.readFileSync(NodePath.join(repoRoot, "apps/mobile/app.config.ts"), "utf8");
  const read = [...config.matchAll(/(?:repoEnv|process\.env)\.([A-Z_]+)/g)].map(([, name]) => name);
  expect(new Set(read.filter((name) => name !== "EXPO_NO_TYPESCRIPT_SETUP"))).toEqual(
    new Set(Object.keys(APP_CONFIG_ENVIRONMENT)),
  );
});
