// @effect-diagnostics nodeBuiltinImport:off - Reads the repository's real lockfile.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  type MobileSent,
  phoneChanges,
  phoneSources,
  planMobileRelease,
  type PlanInput,
} from "./mobile-release-plan.ts";

const build = { version: "0.9.0", commit: "commit-090", updateGroup: null };
const first = { version: "0.9.1", commit: "commit-091", updateGroup: "group-1" };
const second = { version: "0.9.2", commit: "commit-092", updateGroup: "group-2" };

const sent = (change: Partial<MobileSent> = {}): PlanInput["last"] => ({
  known: true,
  state: {
    runtimeVersion: "native-1",
    released: "commit-092",
    rolledBack: false,
    sent: [second, first, build],
    ...change,
  },
});
const plan = (change: Partial<PlanInput> = {}) =>
  planMobileRelease({
    request: "auto",
    version: "0.9.3",
    commit: "commit-093",
    runtimeVersion: "native-1",
    last: sent(),
    order: "newer",
    phoneChanged: true,
    changedSinceReleased: true,
    ...change,
  });
const planned = (change: Partial<PlanInput> = {}) => {
  const result = plan(change);
  if (!result.ok) throw new Error(result.error);
  return result.plan;
};
const error = (change: Partial<PlanInput>) => {
  const result = plan(change);
  return result.ok ? `sent: ${result.plan.action}` : result.error;
};

describe("a published release", () => {
  it("sends an update when only JavaScript changed", () => {
    expect(planned()).toMatchObject({
      action: "update",
      next: {
        runtimeVersion: "native-1",
        released: "commit-093",
        sent: [{ version: "0.9.3", commit: "commit-093", updateGroup: null }, second, first, build],
      },
    });
  });

  it("sends nothing when nothing the phone runs changed, and remembers the release", () => {
    const { action, next } = planned({ phoneChanged: false });
    expect(action).toBe("none");
    expect(next).toMatchObject({ released: "commit-093", sent: [second, first, build] });
  });

  it("builds when the native app changed, and starts the list of what can be taken back again", () => {
    expect(planned({ runtimeVersion: "native-2", phoneChanged: false })).toMatchObject({
      action: "build",
      next: {
        runtimeVersion: "native-2",
        sent: [{ version: "0.9.3", commit: "commit-093", updateGroup: null }],
      },
    });
  });

  it("builds after a build that cannot receive updates, as 0.8.0", () => {
    expect(planned({ last: sent({ runtimeVersion: null, sent: [build] }) }).action).toBe("build");
  });

  it("does not build again when the build's own release is run again", () => {
    const last = sent({ released: build.commit, sent: [build] });
    const rerun = { version: "0.9.0", commit: build.commit, order: "same", last } as const;
    expect(planned({ ...rerun, phoneChanged: false }).action).toBe("none");
  });

  it("stops when it cannot tell what was sent last, and says what to do", () => {
    const message = error({
      last: { known: false, reason: "the marker has expired." },
      order: null,
    });
    expect(message).toContain("the marker has expired.");
    expect(message).toContain("native-1");
    expect(message).toContain("--ref v0.9.3 -f version=0.9.3 -f action=update");
    expect(message).toContain("--ref v0.9.3 -f version=0.9.3 -f action=build");
  });

  it.each(["auto", "build", "update"] as const)("never sends an older version (%s)", (request) => {
    expect(error({ request, order: "other" })).toContain("Nothing was sent");
  });

  it("keeps the build and the newest updates when the list grows", () => {
    const updates = Array.from({ length: 9 }, (_, index) => ({ ...first, commit: `u${index}` }));
    const { next } = planned({ last: sent({ sent: [...updates, build] }) });
    expect(next.sent).toHaveLength(10);
    expect(next.sent.at(1)?.commit).toBe("u0");
    expect(next.sent.at(-1)).toEqual(build);
  });
});

describe("asked for by hand", () => {
  it("builds even though testers already have this native app", () => {
    expect(planned({ request: "build" }).action).toBe("build");
    const last = { known: false, reason: "" } as const;
    expect(planned({ request: "build", last, order: null }).action).toBe("build");
  });

  it("leaves an update for a build no marker names to the check on EAS", () => {
    const { action, next, onNewestBuildOnly } = planned({
      request: "update",
      runtimeVersion: "native-2",
    });
    expect({ action, onNewestBuildOnly }).toEqual({ action: "update", onNewestBuildOnly: true });
    expect(next.sent).toEqual([{ version: "0.9.3", commit: "commit-093", updateGroup: null }]);
  });

  it("replaces the update of a version sent again, and keeps the build of the same commit", () => {
    const again = { request: "update", order: "same" } as const;
    const { next, onNewestBuildOnly } = planned({
      ...again,
      version: "0.9.2",
      commit: "commit-092",
    });
    expect(onNewestBuildOnly).toBe(false);
    expect(next.sent).toEqual([{ ...second, updateGroup: null }, first, build]);
    const last = sent({ released: build.commit, sent: [build] });
    const own = planned({ ...again, version: "0.9.0", commit: build.commit, last });
    expect(own.next.sent).toEqual([build, build]);
  });
});

describe("a rollback", () => {
  const rollback = { request: "rollback", version: "0.9.2", order: null } as const;

  it("returns to the previous update, and that version's release stays taken back", () => {
    const { action, next, rollbackGroup } = planned(rollback);
    expect({ action, rollbackGroup }).toEqual({ action: "rollback", rollbackGroup: "group-1" });
    const last: PlanInput["last"] = { known: true, state: next };
    // Phones run 0.9.1, so 0.9.3 differs for them even when it changed nothing since 0.9.2.
    const unchanged = planned({ last, changedSinceReleased: false });
    expect(unchanged).toMatchObject({
      action: "none",
      next: { released: "commit-093", rolledBack: true, sent: [first, build] },
    });
    expect(planned({ last }).action).toBe("update");
  });

  it("returns to what the build holds when it was the first update", () => {
    const last = sent({ sent: [first, build] });
    expect(planned({ ...rollback, version: "0.9.1", last })).toMatchObject({
      action: "rollback",
      rollbackGroup: null,
      next: { sent: [build] },
    });
  });

  it("refuses to take back a build, another version or an unknown update", () => {
    expect(error({ ...rollback, last: sent({ sent: [build] }) })).toContain("is a build");
    expect(error({ ...rollback, version: "0.9.1" })).toContain("dispatch from its tag v0.9.2");
    expect(error({ ...rollback, last: { known: false, reason: "expired." } })).toContain(
      "expired.",
    );
  });
});

describe("what counts as a change for phones", () => {
  const lock = NodeFS.readFileSync(
    NodePath.resolve(import.meta.dirname, "../../pnpm-lock.yaml"),
    "utf8",
  );
  const sources = phoneSources(lock);
  const changed = (...files: ReadonlyArray<string>) => phoneChanges(files, sources, sources);

  it("follows the app into the workspace packages it uses", () => {
    expect(sources.folders).toEqual(
      expect.arrayContaining(["apps/mobile", "packages/client-runtime", "packages/contracts"]),
    );
    expect(sources.folders).not.toContain("apps/server");
    expect(changed("packages/contracts/src/bot.ts", "apps/mobile/src/App.tsx")).toHaveLength(2);
  });

  it("ignores the rest of the repository, tests and docs", () => {
    expect(
      changed(
        "apps/server/src/bin.ts",
        "apps/web/src/main.tsx",
        "docs/operations/03_release.md",
        "apps/mobile/src/connection/storage.test.ts",
        "apps/mobile/src/persistence/stored-formats/connections.2.json",
        ".github/workflows/release-mobile.yml",
      ),
    ).toEqual([]);
  });

  it("counts a dependency only when the app can reach it", () => {
    const bump = (name: string) => {
      const found = sources.packages.find((entry) => entry.startsWith(`${name}@`));
      const integrity = found?.split(" ")[1] ?? lock.match(/integrity: (sha512-\S+)}/)![1]!;
      return phoneSources(lock.replaceAll(integrity, "sha512-changed"));
    };
    expect(phoneChanges(["pnpm-lock.yaml"], sources, bump("react-native"))).toEqual([
      "pnpm-lock.yaml",
    ]);
    const server = lock.match(/^ {2}node-pty@\S+:\n {4}resolution: \{integrity: (\S+)\}/m)![1]!;
    const other = phoneSources(lock.replaceAll(server, "sha512-changed"));
    expect(phoneChanges(["pnpm-lock.yaml"], sources, other)).toEqual([]);
  });
});
