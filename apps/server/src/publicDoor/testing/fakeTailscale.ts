// @effect-diagnostics nodeBuiltinImport:off -- writes a real command, for real processes to run.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/**
 * Stands for `tailscale` 1.106: what it knows is in files beside it. A Funnel lasts as long as its
 * command, as with the real one, and one on a port in use is refused.
 */
const SOURCE = `
const fs = require("node:fs");
const path = require("node:path");
const at = (name) => path.join(__dirname, name);
const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(at("state.json"), "utf8"));
fs.appendFileSync(at("log"), JSON.stringify(args) + "\\n");
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sessions = () => fs.readdirSync(at("sessions")).filter((pid) => isAlive(Number(pid)))
  .map((pid) => [pid, JSON.parse(fs.readFileSync(at("sessions/" + pid), "utf8"))]);
const config = () => ({ ...state.serve, Foreground: Object.fromEntries(sessions()) });
const fail = (text) => { process.stderr.write(text + "\\n"); process.exit(1); };
if (state.down) fail("failed to connect to local tailscaled; it doesn't appear to be running");
if (args[0] === "status") process.stdout.write(JSON.stringify(state.status));
else if (args[0] === "serve" && args[1] === "status") process.stdout.write(JSON.stringify(config()));
else if (args[0] === "funnel") {
  if (state.asks) {
    process.stdout.write("Funnel is not enabled on your tailnet.\\nTo enable, visit:\\n\\n         https://login.tailscale.com/f/funnel?node=abc\\n");
    setInterval(() => {}, 1000);
  } else {
    const port = /^--https=(\\d+)$/.exec(args[1])[1];
    const mount = /^--set-path=(.+)$/.exec(args[2])[1];
    const taken = [config(), ...sessions().map(([, each]) => each)].some((each) => each.TCP?.[port]);
    if (taken) fail("listener already exists for port " + port);
    const host = state.status.Self.DNSName.replace(/\\.$/, "") + ":" + port;
    fs.writeFileSync(at("sessions/" + process.pid), JSON.stringify({
      TCP: { [port]: { HTTPS: true } },
      Web: { [host]: { Handlers: { [mount]: { Proxy: args[3] } } } },
      AllowFunnel: { [host]: true },
    }));
    process.stdout.write("Available on the internet:\\n\\nhttps://" + host + "\\n");
    setInterval(() => {}, 1000);
  }
} else fail("the fake does not know " + args.join(" "));
`;

export interface FakeState {
  readonly status: object;
  /** What is served in the background, by others. */
  readonly serve?: object;
  readonly down?: boolean;
  /** Funnel waits for its owner to allow it. */
  readonly asks?: boolean;
}

export const READY = {
  Version: "1.106.6-tfake",
  BackendState: "Running",
  Self: {
    DNSName: "box.tail1234.ts.net.",
    CapMap: {
      https: null,
      funnel: null,
      "https://tailscale.com/cap/funnel-ports?ports=443,8443,10000": null,
    },
  },
};

export const makeFakeTailscale = (directory: string) => {
  const command = NodePath.join(directory, "tailscale");
  const at = (name: string) => NodePath.join(directory, name);
  NodeFS.mkdirSync(at("sessions"));
  NodeFS.writeFileSync(at("log"), "");
  NodeFS.writeFileSync(at("fake.cjs"), SOURCE);
  NodeFS.writeFileSync(
    command,
    `#!/bin/sh\nexec "${process.execPath}" "${at("fake.cjs")}" "$@"\n`,
    {
      mode: 0o755,
    },
  );
  const become = (state: FakeState) =>
    NodeFS.writeFileSync(at("state.json"), JSON.stringify(state));
  become({ status: READY });
  return {
    command,
    become,
    /** Every command it was given, without those that only read. */
    changes: () =>
      NodeFS.readFileSync(at("log"), "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as ReadonlyArray<string>)
        .filter((args) => args[0] !== "status" && args[1] !== "status"),
    /** The commands that hold a port open now. */
    running: () =>
      NodeFS.readdirSync(at("sessions"))
        .map(Number)
        .filter((pid) => {
          try {
            process.kill(pid, 0);
            return true;
          } catch {
            return false;
          }
        }),
    /**
     * Runs this in place of `tailscale`, here and under the guard. The machine that runs the tests
     * may have a real one, which must never be reached: only its full path is ever given, and the
     * folder is all the PATH there is.
     */
    layerSpawner: Layer.effect(
      ChildProcessSpawner.ChildProcessSpawner,
      Effect.map(ChildProcessSpawner.ChildProcessSpawner, (real) =>
        ChildProcessSpawner.make((asked) => {
          if (asked._tag !== "StandardCommand") return Effect.die("Only one command at a time");
          const swap = (each: string) => (each === "tailscale" ? command : each);
          return real.spawn(
            ChildProcess.make(
              swap(asked.command),
              asked.args.map((each) => swap(String(each))),
              {
                ...asked.options,
                env: { ...asked.options.env, PATH: directory },
                extendEnv: true,
              },
            ),
          );
        }),
      ),
    ),
  };
};
