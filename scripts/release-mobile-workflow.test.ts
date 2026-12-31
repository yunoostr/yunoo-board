// @effect-diagnostics nodeBuiltinImport:off - Runs release-mobile.yml's checks against a fake gh and a fake eas.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const workflow = NodeFS.readFileSync(
  NodePath.join(repoRoot, ".github/workflows/release-mobile.yml"),
  "utf8",
);

// The `run: |` block of the step, as GitHub hands it to bash.
const stepScript = (name: string): string => {
  const lines = workflow.split("\n");
  const start = lines.indexOf(`      - name: ${name}`);
  const run = lines.findIndex((line, index) => index > start && line === "        run: |");
  const body: Array<string> = [];
  for (const line of lines.slice(run + 1)) {
    if (line.trim() !== "" && !line.startsWith("          ")) break;
    body.push(line.slice(10));
  }
  return body.join("\n");
};

// compare/<sha>...main answers FAKE_STATUS, as GitHub's API does for that commit.
const fakeGh = `#!/usr/bin/env bash
[[ $1 == api && $2 == */compare/*...main && $3 == --jq ]] || exit 2
echo "$FAKE_STATUS"
`;

const checkTag = (ref: string, raw: string, status = "ahead") => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-release-mobile-"));
  try {
    NodeFS.writeFileSync(NodePath.join(root, "gh"), fakeGh, { mode: 0o755 });
    NodeFS.writeFileSync(NodePath.join(root, "output"), "");
    const result = NodeChildProcess.spawnSync(
      "bash",
      ["-e", "-c", stepScript("Check the release tag")],
      {
        encoding: "utf8",
        env: {
          PATH: `${root}${NodePath.delimiter}${process.env.PATH ?? ""}`,
          GITHUB_OUTPUT: NodePath.join(root, "output"),
          GITHUB_REPOSITORY: "yunoostr/yunoo-board",
          GITHUB_REF: ref,
          GITHUB_SHA: "abc",
          RAW: raw,
          FAKE_STATUS: status,
        },
      },
    );
    return {
      status: result.status,
      stdout: result.stdout,
      output: NodeFS.readFileSync(NodePath.join(root, "output"), "utf8"),
    };
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};

it("goes on for a published release or a dispatch on its tag, on a commit of main", () => {
  expect(checkTag("refs/tags/v0.9.0", "v0.9.0")).toMatchObject({
    status: 0,
    output: "version=0.9.0\n",
  });
  expect(checkTag("refs/tags/v0.9.0-beta.1", "0.9.0-beta.1", "identical").status).toBe(0);
});

it("stops a run from a branch, another tag or a commit main does not hold", () => {
  const branch = checkTag("refs/heads/feature", "0.9.0");
  expect(branch.status).toBe(1);
  expect(branch.stdout).toContain("runs only on the tag v0.9.0, not on refs/heads/feature");
  expect(branch.output).toBe("");
  expect(checkTag("refs/tags/v0.8.0", "0.9.0").status).toBe(1);
  expect(checkTag("refs/tags/v0.9.0", "0.9.0", "diverged").stdout).toContain(
    "is not a commit of main",
  );
  expect(checkTag("refs/tags/v0.9.0", "0.9.0", "").status).toBe(1);
  expect(checkTag("refs/tags/vlatest", "latest").stdout).toContain("Invalid version");
});

// `vp exec eas env:list production` prints FAKE_VARIABLES, as eas-cli does with --format short.
const fakeVp = `#!/usr/bin/env bash
[[ "$*" == "exec eas env:list production --include-sensitive --format short" ]] || exit 2
printf 'Environment: production\\n%s\\n' "$FAKE_VARIABLES"
`;

const checkEasEnvironment = (platform: string, variables: ReadonlyArray<string>) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-release-mobile-"));
  try {
    NodeFS.writeFileSync(NodePath.join(root, "vp"), fakeVp, { mode: 0o755 });
    NodeFS.writeFileSync(NodePath.join(root, "output"), "");
    const result = NodeChildProcess.spawnSync(
      "bash",
      ["-e", "-c", stepScript("Check the EAS production environment")],
      {
        encoding: "utf8",
        env: {
          PATH: `${root}${NodePath.delimiter}${process.env.PATH ?? ""}`,
          GITHUB_OUTPUT: NodePath.join(root, "output"),
          PLATFORM: platform,
          // The runner's own value must not hide one missing from EAS.
          YUNOO_EAS_PROJECT_ID: "from-the-runner",
          FAKE_VARIABLES: variables.join("\n"),
        },
      },
    );
    return {
      status: result.status,
      stdout: result.stdout,
      output: NodeFS.readFileSync(NodePath.join(root, "output"), "utf8"),
    };
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};

const secretValue =
  "***** (This is a secret env variable that can only be accessed on EAS builder.)";

it("hands the App Store Connect app id to the submit once EAS production holds every variable", () => {
  const ios = checkEasEnvironment("ios", [
    "YUNOO_APPLE_TEAM_ID=ABCDE12345",
    "YUNOO_ASC_APP_ID=1234567890",
    "YUNOO_EAS_PROJECT_ID=project",
  ]);
  expect(ios).toMatchObject({ status: 0, output: "asc-app-id=1234567890\n" });
  expect(ios.stdout).toBe("::add-mask::1234567890\n");
  const android = ["YUNOO_EAS_PROJECT_ID=project", `GOOGLE_SERVICES_JSON=${secretValue}`];
  expect(checkEasEnvironment("android", android)).toMatchObject({ status: 0, output: "" });
});

it("names what EAS production lacks before anything is built or sent", () => {
  const ios = checkEasEnvironment("ios", ["YUNOO_APPLE_TEAM_ID=ABCDE12345"]);
  expect(ios).toMatchObject({ status: 1, output: "" });
  expect(ios.stdout).toContain(
    "the EAS production environment lacks YUNOO_EAS_PROJECT_ID YUNOO_ASC_APP_ID.",
  );
  const android = checkEasEnvironment("android", ["YUNOO_EAS_PROJECT_ID=project"]);
  expect(android.status).toBe(1);
  expect(android.stdout).toContain("lacks GOOGLE_SERVICES_JSON.");
  const steps = [
    "Choose what to send",
    "Check the EAS production environment",
    "Build on EAS",
    "Bundle the update",
    "Send or take back the update",
    "Record what was sent",
  ];
  const positions = steps.map((name) => workflow.indexOf(`- name: ${name}\n`));
  expect(positions).toEqual(positions.toSorted((a, b) => a - b));
});

it("refuses an App Store Connect app id the runner cannot read or that is not digits", () => {
  for (const value of [secretValue, "dev.yunoo.app"]) {
    const { status, stdout, output } = checkEasEnvironment("ios", [
      "YUNOO_APPLE_TEAM_ID=ABCDE12345",
      "YUNOO_EAS_PROJECT_ID=project",
      `YUNOO_ASC_APP_ID=${value}`,
    ]);
    expect({ status, output }).toEqual({ status: 1, output: "" });
    expect(stdout).toContain("YUNOO_ASC_APP_ID in the EAS production environment must be");
  }
});

it("refuses a variable a build would embed but an update would not", () => {
  const { status, stdout } = checkEasEnvironment("android", [
    "YUNOO_EAS_PROJECT_ID=project",
    `GOOGLE_SERVICES_JSON=${secretValue}`,
    "EXPO_PUBLIC_API=https://example.test",
  ]);
  expect(status).toBe(1);
  expect(stdout).toContain("EXPO_PUBLIC_");
  expect(stdout).not.toContain("example.test");
});

it("gives the Expo key only to the steps that talk to Expo", () => {
  const steps = workflow.slice(workflow.indexOf("  mobile:\n")).split("\n      - name: ").slice(1);
  const holding = (text: string) =>
    steps.filter((step) => step.includes(text)).map((step) => step.split("\n", 1)[0]);
  expect(holding("secrets.EXPO_TOKEN")).toEqual([
    "Check EAS credentials",
    "Check the EAS production environment",
    "Build on EAS",
    "Submit to ${{ matrix.store }}",
    "Send or take back the update",
  ]);
  const bundle = steps.find((step) => step.startsWith("Bundle the update"));
  expect(bundle).toContain("expo export");
  expect(bundle).not.toContain("secrets.");
});

it("installs the web app, which Metro builds the design view from", () => {
  const installed = workflow.match(/install-args: (.*)/)?.[1]?.split(" ");
  expect(installed).toEqual(
    expect.arrayContaining(["--filter=@yunoo/mobile...", "--filter=@yunoo/web..."]),
  );
});

it("puts the runtime version in the build's own profile", () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "yunoo-release-mobile-"));
  try {
    NodeFS.mkdirSync(NodePath.join(root, "apps/mobile"), { recursive: true });
    const easJson = NodePath.join(root, "apps/mobile/eas.json");
    NodeFS.copyFileSync(NodePath.join(repoRoot, "apps/mobile/eas.json"), easJson);
    NodeFS.writeFileSync(NodePath.join(root, "node"), "#!/usr/bin/env bash\n", { mode: 0o755 });
    const result = NodeChildProcess.spawnSync(
      "bash",
      ["-e", "-c", stepScript("Align package versions to release version")],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          PATH: `${root}${NodePath.delimiter}${process.env.PATH ?? ""}`,
          RUNNER_TEMP: root,
          VERSION: "0.9.0",
          RUNTIME_VERSION: "native-1",
        },
      },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(NodeFS.readFileSync(easJson, "utf8")).build.testflight).toMatchObject({
      channel: "production",
      env: { YUNOO_MOBILE_STORE_BUILD: "1", YUNOO_MOBILE_RUNTIME_VERSION: "native-1" },
    });
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});
