// @effect-diagnostics nodeBuiltinImport:off - Drives the real shell installer against a local GitHub fixture.
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

/** The launcher install.sh, `yunoo install`, and `yunoo update` write; exec by absolute path. */
const launcherScript = (executable: string) =>
  `#!/bin/sh\nexec '${executable.replaceAll("'", "'\\''")}' "$@"\n`;

const newerTags = Array.from({ length: 100 }, (_, index) => ({
  tag_name: `v1.2.4-beta.20261020.${200 - index}`,
}));

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")("installer channel lookup", () => {
  it.each([
    ["stable", "1.2.3", 1],
    ["preview", "1.2.4-preview.20261019.50", 0],
  ])(
    "finds %s %s behind a page of newer tags and %i HTTP 504s",
    async (channel, version, failures) => {
      const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "yunoo-install-index-"));
      const target = NodePath.join(root, "home/runtime/versions", version);
      const server = NodeHttp.createServer((request, response) => {
        if (failures-- > 0) return response.writeHead(504).end();
        const url = new URL(request.url ?? "/", "http://fixture");
        const body =
          url.pathname === "/yunoostr/yunoo-board/releases/latest" &&
          request.headers.accept === "application/json"
            ? { tag_name: "v1.2.3" }
            : url.pathname === "/repos/yunoostr/yunoo-board/releases"
              ? { "1": newerTags, "2": [{ tag_name: `v${version}` }, { tag_name: "v1.2.3" }] }[
                  url.searchParams.get("page") ?? ""
                ]
              : undefined;
        if (body === undefined) response.statusCode = 404;
        // The API pretty-prints and the installer reads it line by line.
        response.end(JSON.stringify(body ?? [], null, 2));
      });
      try {
        // An existing completed install isolates release resolution from archive downloads.
        await NodeFSP.mkdir(target, { recursive: true });
        await NodeFSP.writeFile(NodePath.join(target, ".install-complete"), `${version}\n`);
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
        const origin = `http://127.0.0.1:${address.port}`;
        const source = await NodeFSP.readFile(
          NodePath.resolve(import.meta.dirname, "install.sh"),
          "utf8",
        );
        const installer = NodePath.join(root, "install.sh");
        await NodeFSP.writeFile(
          installer,
          source.replace(/https:\/\/(api\.)?github\.com/g, origin),
        );
        const { code, output } = await new Promise<{ code: number | null; output: string }>(
          (resolve, reject) => {
            const child = NodeChildProcess.spawn("sh", [installer], {
              env: {
                ...process.env,
                YUNOO_VERSION: "",
                YUNOO_CHANNEL: channel,
                YUNOO_NO_SETUP: "1",
                YUNOO_HOME: NodePath.join(root, "home"),
                YUNOO_INSTALL_BIN_DIR: NodePath.join(root, "bin"),
                // A wrong version must fail here instead of downloading a real release.
                YUNOO_RELEASE_BASE_URL: origin,
              },
              stdio: ["ignore", "pipe", "pipe"],
            });
            let output = "";
            child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
            child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
            child.on("error", reject);
            child.on("close", (code) => resolve({ code, output }));
          },
        );
        expect(code, output).toBe(0);
        expect(output).toContain(`Installed Yunoo ${version}`);
      } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await NodeFSP.rm(root, { recursive: true, force: true });
      }
    },
  );
});

/** Runs an installer for a version that is already unpacked, so only the yunoo command step runs. */
async function installOver(input: {
  readonly script: "install.sh" | "install.ps1";
  readonly home: string;
  readonly binDir: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
}) {
  const target = NodePath.join(input.home, "runtime", "versions", "1.2.3");
  await NodeFSP.mkdir(target, { recursive: true });
  await NodeFSP.writeFile(NodePath.join(target, ".install-complete"), "1.2.3\n");
  const installer = NodePath.resolve(import.meta.dirname, input.script);
  const [command, args] =
    input.script === "install.sh"
      ? ["sh", [installer]]
      : ["powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", installer]];
  const result = NodeChildProcess.spawnSync(command, args, {
    encoding: "utf8",
    ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    env: {
      ...process.env,
      YUNOO_CHANNEL: "",
      YUNOO_VERSION: "1.2.3",
      YUNOO_HOME: input.home,
      YUNOO_INSTALL_BIN_DIR: input.binDir,
      YUNOO_RELEASE_BASE_URL: "http://127.0.0.1:9",
      YUNOO_NO_SETUP: "1",
      ...input.env,
    },
  });
  return { code: result.status, output: `${result.stdout}${result.stderr}`, target };
}

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")("install.sh yunoo command", () => {
  it("replaces only this home's own launchers and prints a PATH command", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "yunoo-install-link-"));
    try {
      const home = NodePath.join(root, "home");
      const binDir = NodePath.join(root, "bin");
      const link = NodePath.join(binDir, "yunoo");
      await NodeFSP.mkdir(binDir, { recursive: true });

      await NodeFSP.writeFile(link, "#!/bin/sh\necho mine\n");
      const foreign = await installOver({ script: "install.sh", home, binDir });
      expect(foreign.code).not.toBe(0);
      expect(foreign.output).toContain(`another yunoo is already at ${link}`);
      expect(await NodeFSP.readFile(link, "utf8")).toBe("#!/bin/sh\necho mine\n");
      // Not even from inside the versions folder, where `.` would resolve into it.
      const fromVersions = await installOver({
        script: "install.sh",
        home,
        binDir,
        cwd: foreign.target,
      });
      expect(fromVersions.code).not.toBe(0);
      expect(await NodeFSP.readFile(link, "utf8")).toBe("#!/bin/sh\necho mine\n");

      // A link that only looks like it points into versions (join() would normalize the ..).
      await NodeFSP.rm(link);
      await NodeFSP.mkdir(NodePath.join(home, "other"), { recursive: true });
      await NodeFSP.writeFile(NodePath.join(home, "other/yunoo"), "#!/bin/sh\n");
      await NodeFSP.symlink(`${home}/runtime/versions/../../other/yunoo`, link);
      const climbing = await installOver({ script: "install.sh", home, binDir });
      expect(climbing.code).not.toBe(0);
      expect(await NodeFSP.readlink(link)).toBe(`${home}/runtime/versions/../../other/yunoo`);

      // Only `<version>/yunoo` counts, not another program inside a version.
      await NodeFSP.rm(link);
      await NodeFSP.symlink(NodePath.join(home, "runtime/versions/1.0.0/helper"), link);
      const sibling = await installOver({ script: "install.sh", home, binDir });
      expect(sibling.code).not.toBe(0);
      expect(await NodeFSP.readlink(link)).toBe(
        NodePath.join(home, "runtime/versions/1.0.0/helper"),
      );

      // An upgrade over an older version's link, written through a symlinked yunoo home.
      await NodeFSP.rm(link);
      await NodeFSP.symlink(NodePath.join(home, "runtime/versions/1.0.0/yunoo"), link);
      await NodeFSP.symlink(home, NodePath.join(root, "alias"));
      const upgrade = await installOver({
        script: "install.sh",
        home: NodePath.join(root, "alias"),
        binDir,
        env: { HOME: root, SHELL: "/bin/zsh", PATH: "/usr/bin:/bin" },
      });
      expect(upgrade.code, upgrade.output).toBe(0);
      expect(await NodeFSP.readFile(link, "utf8")).toBe(
        launcherScript(NodePath.join(root, "alias/runtime/versions/1.2.3/yunoo")),
      );
      expect(upgrade.output).toContain(
        `printf '\\n%s\\n' 'export PATH="$PATH:$HOME/bin"' >> ~/.zshrc`,
      );

      // Containers and CI often have no SHELL; `set -u` must not stop the installer there.
      const noShell = await installOver({
        script: "install.sh",
        home,
        binDir,
        env: { HOME: root, SHELL: undefined, PATH: "/usr/bin:/bin" },
      });
      expect(noShell.code, noShell.output).toBe(0);
      expect(noShell.output).toContain(`Add ${binDir} to your PATH`);

      // Its folder on PATH with a trailing slash is still this yunoo, not another one.
      const slashed = await installOver({
        script: "install.sh",
        home,
        binDir,
        env: { HOME: root, PATH: `${binDir}/:/usr/bin:/bin` },
      });
      expect(slashed.code, slashed.output).toBe(0);
      expect(slashed.output).toContain("Run yunoo to use Yunoo here");

      // A relative folder is made absolute, so the PATH command never follows the working directory.
      const relative = await installOver({
        script: "install.sh",
        home,
        binDir: "bin",
        cwd: root,
        env: { HOME: root, SHELL: "/bin/zsh", PATH: "/usr/bin:/bin" },
      });
      expect(relative.code, relative.output).toBe(0);
      expect(relative.output).toContain(`'export PATH="$PATH:$HOME/bin"'`);

      // A launcher script someone edited is theirs now.
      const edited = `${launcherScript(NodePath.join(home, "runtime/versions/1.2.3/yunoo"))}# mine\n`;
      await NodeFSP.writeFile(link, edited);
      const overEdited = await installOver({ script: "install.sh", home, binDir });
      expect(overEdited.code).not.toBe(0);
      expect(await NodeFSP.readFile(link, "utf8")).toBe(edited);

      await NodeFSP.rm(link);
      await NodeFSP.symlink(NodePath.join(home, "bin/yunoo"), link);
      const overDesktop = await installOver({
        script: "install.sh",
        home: `${home}//`,
        binDir: `${binDir}/`,
      });
      expect(overDesktop.code, overDesktop.output).toBe(0);
      expect(await NodeFSP.readFile(link, "utf8")).toBe(
        launcherScript(NodePath.join(home, "runtime/versions/1.2.3/yunoo")),
      );
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
});

const PROTECT_QUESTION = "Protect my apps? [Y/n]";
/** What the help of `yunoo protect` says in a release this script can offer it with. */
const OFFERED_HELP = "Offered at install.";
const SETUP_QUESTION =
  "Set up Yunoo on this server now? It installs the background service and pairs your apps. [Y/n]";
const ROOT_QUESTION = "Create a user named yunoo and install Yunoo there? [Y/n]";

/** Shown just before the first question, by the fake yunoo. */
const BEFORE_QUESTIONS = "BEFORE-QUESTIONS";

/**
 * Runs install.sh over an unpacked fake yunoo that records its arguments and the first line it reads.
 * `protectHelp` is what its `protect --help` prints; `protect` exits with `protectCode`.
 */
async function installThenAsk(input: {
  readonly terminal: boolean;
  /** What is typed once each text shows, in this order. */
  readonly typed?: ReadonlyArray<readonly [shown: string, keys: string]>;
  /** Enter is typed before the first question. */
  readonly enterFirst?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly protectHelp?: string;
  readonly protectCode?: number;
  /** `protect` stops with `protectCode` once protection is on. */
  readonly protectIsOn?: boolean;
  /** What an earlier install left in the yunoo home. */
  readonly earlier?: "userdata" | "runtime/launchers";
  /** The shell line that runs the installer in the terminal. */
  readonly line?: string;
}) {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "yunoo-install-setup-"));
  try {
    const home = NodePath.join(root, "home");
    const target = NodePath.join(home, "runtime/versions/1.2.3");
    const record = NodePath.join(root, "ran");
    const goOn = NodePath.join(root, "go-on");
    await NodeFSP.mkdir(target, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(target, ".install-complete"), "1.2.3\n");
    await NodeFSP.writeFile(
      NodePath.join(target, "yunoo"),
      `#!/bin/sh
if [ "$*" = "protect --help" ]; then
  if ${input.enterFirst === true}; then
    printf '${BEFORE_QUESTIONS}' >/dev/tty
    until [ -e '${goOn}' ]; do sleep 0.01; done
  fi
  echo '${input.protectHelp ?? "SUBCOMMANDS login"}'
  exit 0
fi
read -r line
printf '%s %s\\n' "$*" "$line" >> '${record}'
[ "$1" = protect ] && ${input.protectIsOn === true} && mkdir -p '${home}/userdata' && : >'${home}/userdata/protect.json'
[ "$1" = protect ] && exit ${input.protectCode ?? 0}
exit 7
`,
      { mode: 0o755 },
    );
    if (input.earlier === "userdata") await NodeFSP.mkdir(NodePath.join(home, "userdata"));
    if (input.earlier === "runtime/launchers") {
      await NodeFSP.writeFile(NodePath.join(home, "runtime/launchers"), "/elsewhere/yunoo\n");
    }
    const installer = NodePath.resolve(import.meta.dirname, "install.sh");
    const env = {
      ...process.env,
      YUNOO_CHANNEL: "",
      YUNOO_VERSION: "1.2.3",
      YUNOO_HOME: home,
      YUNOO_INSTALL_BIN_DIR: NodePath.join(root, "bin"),
      YUNOO_RELEASE_BASE_URL: "http://127.0.0.1:9",
      YUNOO_NO_SETUP: "",
      NO_COLOR: "1",
      INSTALLER: installer,
      ...input.env,
    };
    // script gives the installer a pseudo-terminal; setsid (detached) leaves it without one.
    const child = input.terminal
      ? NodeChildProcess.spawn("script", ["-qec", input.line ?? 'sh "$INSTALLER"', "/dev/null"], {
          env,
        })
      : NodeChildProcess.spawn("sh", [installer], { env, detached: true, stdio: "pipe" });
    let output = "";
    let read = 0;
    const steps = [
      ...(input.enterFirst === true ? [[BEFORE_QUESTIONS, "\n"] as const] : []),
      ...(input.typed ?? []),
    ];
    const onOutput = (chunk: Buffer) => {
      output += chunk.toString();
      for (let step = steps[0]; step !== undefined; step = steps[0]) {
        const [shown, keys] = step;
        const at = output.indexOf(shown, read);
        if (at < 0) break;
        read = at + shown.length;
        steps.shift();
        child.stdin?.write(keys);
      }
      // The terminal echoes Enter once it holds it.
      if (output.includes(`${BEFORE_QUESTIONS}\r\n`)) NodeFS.writeFileSync(goOn, "");
    };
    child.stdout?.on("data", onOutput);
    child.stderr?.on("data", onOutput);
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    const ran = await NodeFSP.readFile(record, "utf8").catch(() => undefined);
    return { code, output, ran };
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
}

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
  "install.sh setup question",
  () => {
    it("runs yunoo up with the terminal on Enter and returns its exit code", async () => {
      const result = await installThenAsk({
        terminal: true,
        typed: [[SETUP_QUESTION, "\nhello\n"]],
      });
      expect(result.output).toContain(SETUP_QUESTION);
      expect(result.ran).toBe("up hello\n");
      expect(result.code).toBe(7);
    });

    it("prints the PATH message and installs nothing more on n", async () => {
      const result = await installThenAsk({ terminal: true, typed: [[SETUP_QUESTION, "n\n"]] });
      expect(result.output).toContain(SETUP_QUESTION);
      expect(result.output).toContain("PATH");
      expect(result.ran).toBeUndefined();
      expect(result.code).toBe(0);
    });

    it("says only to connect again when ~/.profile adds ~/.local/bin at login", async () => {
      const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "yunoo-install-profile-"));
      try {
        await NodeFSP.writeFile(
          NodePath.join(home, ".profile"),
          'if [ -d "$HOME/.local/bin" ] ; then\n    PATH="$HOME/.local/bin:$PATH"\nfi\n',
        );
        const env = {
          HOME: home,
          SHELL: "/bin/bash",
          YUNOO_INSTALL_BIN_DIR: NodePath.join(home, ".local/bin"),
          PATH: "/usr/bin:/bin",
        };
        const profile = await installThenAsk({
          terminal: true,
          typed: [[SETUP_QUESTION, "n\n"]],
          env,
        });
        expect(profile.output).toContain("Connect as ");
        expect(profile.output).not.toContain("~/.bashrc");
        await NodeFSP.rm(NodePath.join(home, ".local"), { recursive: true });
        await NodeFSP.writeFile(NodePath.join(home, ".bash_profile"), "");
        const bashProfile = await installThenAsk({
          terminal: true,
          typed: [[SETUP_QUESTION, "n\n"]],
          env,
        });
        expect(bashProfile.output).toContain("~/.bashrc");
      } finally {
        await NodeFSP.rm(home, { recursive: true, force: true });
      }
    });

    it("does not ask without a terminal", async () => {
      const result = await installThenAsk({ terminal: false });
      expect(result.output).not.toContain(SETUP_QUESTION);
      expect(result.output).toContain("PATH");
      expect(result.ran).toBeUndefined();
      expect(result.code).toBe(0);
    });

    it("does not ask with YUNOO_NO_SETUP=1", async () => {
      const result = await installThenAsk({ terminal: true, env: { YUNOO_NO_SETUP: "1" } });
      expect(result.output).not.toContain(SETUP_QUESTION);
      expect(result.ran).toBeUndefined();
      expect(result.code).toBe(0);
    });
  },
);

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
  "install.sh protection question",
  () => {
    const LATER = "Run yunoo protect to protect them.";

    it("asks before the setup question, also through a pipe, and runs yunoo protect on Enter", async () => {
      const result = await installThenAsk({
        terminal: true,
        typed: [
          [PROTECT_QUESTION, "\nsecret\n"],
          [SETUP_QUESTION, "n\n"],
        ],
        protectHelp: OFFERED_HELP,
        line: 'cat "$INSTALLER" | sh',
      });
      expect(result.output).toContain(
        "Yunoo creates a hidden account for your bots on this server.",
      );
      expect(result.output.indexOf(PROTECT_QUESTION)).toBeLessThan(
        result.output.indexOf(SETUP_QUESTION),
      );
      expect(result.ran).toBe("protect secret\n");
      expect(result.output).not.toContain("Your apps are not protected");
      expect(result.code).toBe(0);
    });

    it("changes nothing on n and goes on with the install", async () => {
      const result = await installThenAsk({
        terminal: true,
        typed: [
          [PROTECT_QUESTION, "n\n"],
          [SETUP_QUESTION, "\nhello\n"],
        ],
        protectHelp: OFFERED_HELP,
      });
      expect(result.output).toContain(
        "Your apps are not protected: bots in Full access can use all of them.",
      );
      expect(result.output).toContain("Run yunoo protect to protect them later.");
      expect(result.ran).toBe("up hello\n");
    });

    it("says Yunoo works without it when protection fails, and goes on", async () => {
      const result = await installThenAsk({
        terminal: true,
        typed: [
          [PROTECT_QUESTION, "y\nx\n"],
          [SETUP_QUESTION, "\nhello\n"],
        ],
        protectHelp: OFFERED_HELP,
        protectCode: 1,
      });
      expect(result.output).toContain(
        "Your apps are not protected. Yunoo is installed, and your bots work without it.",
      );
      expect(result.ran).toBe("protect x\nup hello\n");
    });

    it.each([
      { answer: "n", keys: "n\n", ran: undefined },
      { answer: "Enter", keys: "\nx\n", ran: "protect x\n" },
    ])("takes $answer after the question, not an Enter from before it", async ({ keys, ran }) => {
      const result = await installThenAsk({
        terminal: true,
        enterFirst: true,
        typed: [
          [PROTECT_QUESTION, keys],
          [SETUP_QUESTION, "n\n"],
        ],
        protectHelp: OFFERED_HELP,
      });
      expect(result.output).toContain(SETUP_QUESTION);
      expect(result.ran).toBe(ran);
      expect(result.code).toBe(0);
    });

    it("takes no Enter from before the setup question either", async () => {
      const result = await installThenAsk({
        terminal: true,
        enterFirst: true,
        typed: [[SETUP_QUESTION, "n\n"]],
      });
      expect(result.ran).toBeUndefined();
      expect(result.code).toBe(0);
    });

    it("leaves the terminal as it was, also on Ctrl-C before the question", async () => {
      const tools = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "yunoo-install-tty-"));
      try {
        // Holds the script where it has changed the terminal.
        await NodeFSP.writeFile(
          NodePath.join(tools, "dd"),
          "#!/bin/sh\nprintf DROPPING >/dev/tty\nexec sleep 30\n",
          { mode: 0o755 },
        );
        const states = 'trap : INT; stty -g; sh "$INSTALLER"; echo " code $?"; stty -g';
        const answered = await installThenAsk({
          terminal: true,
          typed: [[SETUP_QUESTION, "n\n"]],
          line: states,
        });
        const stopped = await installThenAsk({
          terminal: true,
          typed: [["DROPPING", "\u0003"]],
          line: states,
          env: { PATH: `${tools}:${process.env.PATH ?? ""}` },
        });
        expect(answered.output).toContain(" code 0");
        expect(stopped.output).toContain(" code 130");
        expect(stopped.output).not.toContain(SETUP_QUESTION);
        for (const { output } of [answered, stopped]) {
          const [before, after] = output.match(/^[0-9a-f]+(?::[0-9a-f]+){10,}/gm) ?? [];
          expect(before).toBeDefined();
          expect(after).toBe(before);
        }
      } finally {
        await NodeFSP.rm(tools, { recursive: true, force: true });
      }
    });

    it("says protection is on when it stops only after that", async () => {
      const result = await installThenAsk({
        terminal: true,
        typed: [
          [PROTECT_QUESTION, "\nx\n"],
          [SETUP_QUESTION, "n\n"],
        ],
        protectHelp: OFFERED_HELP,
        protectCode: 130,
        protectIsOn: true,
      });
      expect(result.output).toContain("Your apps are protected. Run yunoo protect status to see");
      expect(result.output).not.toContain("Your apps are not protected");
      expect(result.code).toBe(0);
    });

    it.each<[string, Parameters<typeof installThenAsk>[0]]>([
      ["without a terminal", { terminal: false }],
      ["with YUNOO_NO_SETUP=1", { terminal: true, env: { YUNOO_NO_SETUP: "1" } }],
      ["with its output redirected", { terminal: true, line: 'sh "$INSTALLER" 2>&1 | cat' }],
      [
        "with its errors redirected",
        { terminal: true, line: 'sh "$INSTALLER" 2>"$INSTALLER_LOG"' },
      ],
      ["from the background", { terminal: true, line: 'timeout 60 sh "$INSTALLER"; exit $?' }],
    ])("asks nothing %s, turns nothing on and says how to later", async (_, input) => {
      const logs = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "yunoo-install-log-"));
      try {
        const log = NodePath.join(logs, "log");
        const result = await installThenAsk({
          ...input,
          protectHelp: OFFERED_HELP,
          env: { ...input.env, INSTALLER_LOG: log },
        });
        const output = result.output + (await NodeFSP.readFile(log, "utf8").catch(() => ""));
        expect(output).not.toContain("[Y/n]");
        expect(output).toContain(LATER);
        expect(result.ran).toBeUndefined();
        expect(result.code).toBe(0);
      } finally {
        await NodeFSP.rm(logs, { recursive: true, force: true });
      }
    });

    it.each(["userdata", "runtime/launchers"] as const)(
      "says nothing of it over an install that left %s",
      async (earlier) => {
        const result = await installThenAsk({
          terminal: true,
          typed: [[SETUP_QUESTION, "n\n"]],
          protectHelp: OFFERED_HELP,
          earlier,
        });
        expect(result.output).toContain(SETUP_QUESTION);
        expect(result.output).not.toContain(PROTECT_QUESTION);
        expect(result.output).not.toContain("yunoo protect");
        expect(result.ran).toBeUndefined();
      },
    );

    it("says nothing of it with a release that has yunoo protect but doesn't offer it", async () => {
      const result = await installThenAsk({ terminal: true, typed: [[SETUP_QUESTION, "n\n"]] });
      expect(result.output).toContain(SETUP_QUESTION);
      expect(result.output).not.toContain("Protect my apps");
      expect(result.output).not.toContain("yunoo protect");
      expect(result.ran).toBeUndefined();
    });

    it("says it in the words of the app's own window", async () => {
      const words = async (file: string) =>
        (await NodeFSP.readFile(NodePath.resolve(import.meta.dirname, file), "utf8")).replace(
          /\s+/g,
          " ",
        );
      const dialog = await words("../apps/web/src/components/protection/ProtectDialog.tsx");
      const script = await words("install.sh");
      for (const said of [
        "Protect my apps",
        "Yunoo creates a hidden account for your bots on",
        "You never have to open it.",
        "They keep your projects, but only use the apps you give them, even in Full access.",
        "They all share that connection.",
        "Your bots no longer use your SSH keys",
        "They share one account, so a bot can read the threads of the others.",
        "Your apps are not protected",
        "Your apps are protected",
      ]) {
        expect(dialog).toContain(said);
        expect(script).toContain(said);
      }
    });

    it("looks for the words the command's help has", async () => {
      const source = (file: string) =>
        NodeFSP.readFile(NodePath.resolve(import.meta.dirname, file), "utf8");
      expect(await source("install.sh")).toContain(`*'${OFFERED_HELP}'*`);
      expect(await source("../apps/server/src/cli/protect.ts")).toContain(
        `OFFERED_AT_INSTALL = "${OFFERED_HELP}"`,
      );
    });
  },
);

/**
 * Runs install.sh as a fake root: id, useradd, runuser, loginctl, and tailscale only record their arguments.
 * With `without`, that command is missing and PATH holds nothing else but sh and uname.
 */
async function installAsRoot(
  input: Parameters<typeof installThenAsk>[0] & {
    readonly without?: string;
    /** A home an earlier yunoo account left. */
    readonly homeLeft?: boolean;
  },
) {
  const tools = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "yunoo-install-root-"));
  try {
    const calls = NodePath.join(tools, "calls");
    const recorder = `#!/bin/sh\nprintf '%s\\n' "\${0##*/} $*" >> '${calls}'\n`;
    await NodeFSP.writeFile(
      NodePath.join(tools, "id"),
      `${recorder}[ "$1" = -u ] && echo 0 || exit 1\n`,
      { mode: 0o755 },
    );
    for (const command of ["loginctl", "tailscale"]) {
      await NodeFSP.writeFile(NodePath.join(tools, command), recorder, { mode: 0o755 });
    }
    // `useradd -D` names the folder new homes go to: here one with no yunoo in it, or with one.
    await NodeFSP.mkdir(NodePath.join(tools, "homes", input.homeLeft ? "yunoo" : ""), {
      recursive: true,
    });
    await NodeFSP.writeFile(
      NodePath.join(tools, "useradd"),
      `#!/bin/sh\n[ "$1" = -D ] && echo 'HOME=${tools}/homes' && exit\n${recorder}`,
      { mode: 0o755 },
    );
    await NodeFSP.writeFile(
      NodePath.join(tools, "runuser"),
      `${recorder}printf 'url %s asks %s\\n' "$YUNOO_INSTALL_SCRIPT_URL" "$YUNOO_ROOT_ASKS" >> '${calls}'\n`,
      { mode: 0o755 },
    );
    if (input.without !== undefined) {
      await NodeFSP.rm(NodePath.join(tools, input.without));
      for (const command of ["sh", "uname"]) {
        const executable = NodeChildProcess.execFileSync(
          "sh",
          ["-c", 'command -v "$1"', "sh", command],
          { encoding: "utf8" },
        ).trim();
        await NodeFSP.symlink(executable, NodePath.join(tools, command));
      }
    }
    const result = await installThenAsk({
      ...input,
      env: {
        PATH: input.without === undefined ? `${tools}:${process.env.PATH ?? ""}` : tools,
        SUDO_USER: "",
        ...input.env,
      },
    });
    const log = await NodeFSP.readFile(calls, "utf8");
    return { ...result, calls: log.split("\n").filter((line) => line && !line.startsWith("id ")) };
  } finally {
    await NodeFSP.rm(tools, { recursive: true, force: true });
  }
}

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")("install.sh as root", () => {
  it("refuses under sudo and names the user to run it as", async () => {
    const result = await installAsRoot({ terminal: true, env: { SUDO_USER: "alice" } });
    expect(result.output).toContain("Yunoo does not run as root.");
    expect(result.output).toContain("Run this command without sudo, as alice.");
    expect(result.output).not.toContain(ROOT_QUESTION);
    expect(result.calls).toEqual([]);
    expect(result.code).toBe(1);
  });

  it("prints the commands to run by hand without a terminal", async () => {
    const result = await installAsRoot({ terminal: false });
    expect(result.output).not.toContain(ROOT_QUESTION);
    expect(result.output).toContain("useradd --create-home --shell /bin/bash yunoo");
    expect(result.output).toContain("loginctl enable-linger yunoo");
    expect(result.output).toContain("curl -fsSL https://code.yunoo.dev/install.sh | sh");
    expect(result.calls).toEqual([]);
    expect(result.code).toBe(1);
  });

  it("creates nothing on n", async () => {
    const result = await installAsRoot({ terminal: true, typed: [[ROOT_QUESTION, "n\n"]] });
    expect(result.output).toContain(ROOT_QUESTION);
    expect(result.output).toContain("useradd --create-home --shell /bin/bash yunoo");
    expect(result.calls).toEqual([]);
    expect(result.code).toBe(1);
  });

  it("creates yunoo and runs the installer as yunoo with YUNOO_CREATE_USER=1", async () => {
    const result = await installAsRoot({
      terminal: false,
      env: { YUNOO_CREATE_USER: "1", YUNOO_INSTALL_SCRIPT_URL: "http://127.0.0.1:9/install.sh" },
    });
    expect(result.output).not.toContain(ROOT_QUESTION);
    expect(result.calls).toEqual([
      "useradd --create-home --shell /bin/bash yunoo",
      // Its home is closed before anything goes there.
      expect.stringMatching(/^runuser -u yunoo -- chmod o-rwx \S+$/),
      "url http://127.0.0.1:9/install.sh asks ",
      "loginctl enable-linger yunoo",
      "tailscale set --operator=yunoo",
      'runuser -l yunoo -w YUNOO_INSTALL_SCRIPT_URL,YUNOO_VERSION,YUNOO_CHANNEL,YUNOO_RELEASE_BASE_URL,YUNOO_NO_SETUP,YUNOO_ROOT_ASKS -c curl -fsSL "$YUNOO_INSTALL_SCRIPT_URL" | sh',
      "url http://127.0.0.1:9/install.sh asks 1",
      // Whether this release offers protection is asked as yunoo, never as root.
      expect.stringMatching(/^runuser -u yunoo -- \S+\/\.local\/bin\/yunoo protect --help$/),
      "url http://127.0.0.1:9/install.sh asks 1",
    ]);
    // Root has no key to copy here, so yunoo cannot be reached over SSH yet.
    expect(result.output).toContain("The yunoo user has no SSH key");
    expect(result.output).toContain("run passwd yunoo");
    expect(result.output).not.toContain("Next time, connect as yunoo");
    expect(result.code).toBe(0);
  });

  it("leaves every question to the yunoo user when an earlier one left a home", async () => {
    const result = await installAsRoot({
      terminal: false,
      homeLeft: true,
      env: { YUNOO_CREATE_USER: "1", YUNOO_INSTALL_SCRIPT_URL: "http://127.0.0.1:9/install.sh" },
    });
    expect(result.calls.filter((call) => call.startsWith("url "))).toEqual([
      "url http://127.0.0.1:9/install.sh asks ",
    ]);
    expect(result.code).toBe(0);
  });

  it("changes nothing when runuser is missing", async () => {
    const result = await installAsRoot({
      terminal: false,
      without: "runuser",
      env: { YUNOO_CREATE_USER: "1" },
    });
    expect(result.output).toContain("runuser is required to create the yunoo user");
    expect(result.calls).toEqual([]);
    expect(result.code).toBe(1);
  });
});

describe.skipIf(HostProcess.Platform.defaultValue() !== "win32")(
  "install.ps1 yunoo command",
  () => {
    it("replaces only its own yunoo.cmd, also in non-ASCII and bracketed paths", async () => {
      const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "yunoo-install-ps1-"));
      try {
        // Windows PowerShell 5.1 reads files as ANSI by default and expands wildcards in paths.
        const home = NodePath.join(root, "José", ".yunoo");
        const binDir = NodePath.join(root, "bin[yunoo]");
        const shim = NodePath.join(binDir, "yunoo.cmd");
        await NodeFSP.mkdir(binDir, { recursive: true });

        const desktopShim = '@echo off\r\n"C:\\Program Files\\yunoo\\yunoo.exe" "x" %*\r\n';
        await NodeFSP.writeFile(shim, desktopShim);
        const foreign = await installOver({ script: "install.ps1", home, binDir });
        expect(foreign.code).not.toBe(0);
        expect(foreign.output).toContain("another yunoo is already at");
        expect(await NodeFSP.readFile(shim, "utf8")).toBe(desktopShim);

        // A hand-edited wrapper may set its own environment; replacing it would drop that.
        const edited = `@echo off\r\nset "YUNOO_HOME=D:\\other"\r\n"${NodePath.join(home, "runtime", "versions", "1.0.0", "yunoo.exe")}" %*`;
        await NodeFSP.writeFile(shim, edited, "utf8");
        const wrapper = await installOver({ script: "install.ps1", home, binDir });
        expect(wrapper.code).not.toBe(0);
        expect(await NodeFSP.readFile(shim, "utf8")).toBe(edited);

        const climbing = `@echo off\r\n"${NodePath.join(home, "runtime", "versions")}\\..\\other\\yunoo.exe" %*`;
        await NodeFSP.writeFile(shim, climbing, "utf8");
        const outside = await installOver({ script: "install.ps1", home, binDir });
        expect(outside.code).not.toBe(0);
        expect(await NodeFSP.readFile(shim, "utf8")).toBe(climbing);

        const older = NodePath.join(home, "runtime", "versions", "1.0.0", "yunoo.exe");
        await NodeFSP.writeFile(shim, `@echo off\r\n"${older}" %*`, "utf8");
        const upgrade = await installOver({ script: "install.ps1", home, binDir });
        expect(upgrade.code, upgrade.output).toBe(0);
        expect(await NodeFSP.readFile(shim, "utf8")).toContain(
          NodePath.join(upgrade.target, "yunoo.exe"),
        );

        // Said at a first install only.
        const linuxOnly = "works on Linux only for now";
        expect(upgrade.output).not.toContain(linuxOnly);
        const first = await installOver({
          script: "install.ps1",
          home: NodePath.join(root, "new"),
          binDir: NodePath.join(root, "newbin"),
        });
        expect(first.output).toContain(linuxOnly);

        const again = await installOver({ script: "install.ps1", home, binDir });
        expect(again.code, again.output).toBe(0);

        // Another yunoo first on PATH still runs, so the installer names this one in full.
        const otherBin = NodePath.join(root, "other");
        await NodeFSP.mkdir(otherBin);
        await NodeFSP.writeFile(NodePath.join(otherBin, "yunoo.cmd"), "@echo off\r\n");
        // Windows spells it Path; a second PATH key would be ambiguous.
        const pathKey =
          Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
        const shadowed = await installOver({
          script: "install.ps1",
          home,
          binDir,
          env: { [pathKey]: `${otherBin};${process.env[pathKey] ?? ""}` },
        });
        expect(shadowed.code, shadowed.output).toBe(0);
        expect(shadowed.output).toContain(
          `Another yunoo at ${NodePath.join(otherBin, "yunoo.cmd")} runs first`,
        );

        // Its own folder on PATH with a trailing separator is already on PATH.
        const slashed = await installOver({
          script: "install.ps1",
          home,
          binDir,
          env: { [pathKey]: `${binDir}\\;${process.env[pathKey] ?? ""}` },
        });
        expect(slashed.code, slashed.output).toBe(0);
        expect(slashed.output).toContain("to use Yunoo here");
        // The same when the install folder itself is given with a trailing separator.
        const bothSlashed = await installOver({
          script: "install.ps1",
          home,
          binDir: `${binDir}\\`,
          env: { [pathKey]: `${binDir}\\;${process.env[pathKey] ?? ""}` },
        });
        expect(bothSlashed.code, bothSlashed.output).toBe(0);
        expect(bothSlashed.output).toContain("to use Yunoo here");
      } finally {
        await NodeFSP.rm(root, { recursive: true, force: true });
      }
    });
  },
);

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")("installer checksum", () => {
  it.each(
    ["home\\data", "home\ndata"].flatMap((homeName) =>
      [true, false].map((validChecksum) => ({ homeName, validChecksum })),
    ),
  )(
    "verifies home $homeName with valid checksum $validChecksum",
    async ({ homeName, validChecksum }) => {
      const availableTools = ["sha256sum", "shasum"].filter(
        (tool) =>
          NodeChildProcess.spawnSync("sh", ["-c", 'command -v "$1"', "sh", tool]).status === 0,
      );
      expect(availableTools.length).toBeGreaterThan(0);
      for (const checksumTool of availableTools) {
        const root = await NodeFSP.mkdtemp(
          NodePath.join(NodeOS.tmpdir(), "yunoo-install-checksum-"),
        );
        const home = NodePath.join(root, homeName);
        const version = "1.2.3";
        const stem = `yunoo-${version}-linux-${HostProcess.Architecture.defaultValue()}`;
        const archiveName = `${stem}.tar.gz`;
        const server = NodeHttp.createServer();
        try {
          const tools = NodePath.join(root, "tools");
          await NodeFSP.mkdir(tools);
          for (const command of [
            "sh",
            "uname",
            "tar",
            "gzip",
            "cut",
            "curl",
            "grep",
            "mkdir",
            "mktemp",
            "rm",
            "mv",
            "ln",
            "chmod",
            "sed",
            checksumTool,
          ]) {
            const executable = NodeChildProcess.execFileSync(
              "sh",
              ["-c", 'command -v "$1"', "sh", command],
              { encoding: "utf8" },
            ).trim();
            await NodeFSP.symlink(executable, NodePath.join(tools, command));
          }
          await NodeFSP.mkdir(NodePath.join(root, stem));
          await NodeFSP.writeFile(
            NodePath.join(root, stem, "yunoo"),
            "#!/bin/sh\necho 'yunoo v1.2.3'\n",
            { mode: 0o755 },
          );
          const archivePath = NodePath.join(root, archiveName);
          NodeChildProcess.execFileSync("tar", ["-czf", archivePath, "-C", root, stem]);
          const archive = await NodeFSP.readFile(archivePath);
          const digest = NodeCrypto.createHash("sha256").update(archive).digest("hex");
          server.on("request", (request, response) => {
            response.end(
              request.url?.endsWith("/SHA256SUMS")
                ? `${validChecksum ? digest : "0".repeat(64)}  ${archiveName}\n`
                : archive,
            );
          });
          await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
          const address = server.address();
          if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
          const { code, output } = await new Promise<{ code: number | null; output: string }>(
            (resolve, reject) => {
              const child = NodeChildProcess.spawn(
                "sh",
                [NodePath.resolve(import.meta.dirname, "install.sh")],
                {
                  env: {
                    ...process.env,
                    PATH: tools,
                    YUNOO_VERSION: version,
                    YUNOO_HOME: home,
                    YUNOO_INSTALL_BIN_DIR: NodePath.join(root, "bin"),
                    YUNOO_RELEASE_BASE_URL: `http://127.0.0.1:${address.port}`,
                  },
                  stdio: ["ignore", "pipe", "pipe"],
                },
              );
              let output = "";
              child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
              child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
              child.on("error", reject);
              child.on("close", (code) => resolve({ code, output }));
            },
          );
          const versions = NodePath.join(home, "runtime/versions");
          if (validChecksum) {
            expect(code, `${checksumTool}: ${output}`).toBe(0);
            expect(
              await NodeFSP.readFile(NodePath.join(versions, version, ".install-complete"), "utf8"),
            ).toBe("1.2.3\n");
            expect(
              NodeChildProcess.execFileSync(NodePath.join(root, "bin/yunoo"), ["--version"], {
                encoding: "utf8",
              }).trim(),
            ).toBe("yunoo v1.2.3");
          } else {
            expect(code).not.toBe(0);
            expect(output).toContain("checksum mismatch");
            expect(output).not.toContain("Installed Yunoo");
            expect(await NodeFSP.readdir(versions)).toEqual([]);
          }
        } finally {
          server.closeAllConnections();
          await new Promise<void>((resolve) => server.close(() => resolve()));
          await NodeFSP.rm(root, { recursive: true, force: true });
        }
      }
    },
  );
});
