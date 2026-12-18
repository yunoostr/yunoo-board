// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalTimers:off globalFetch:off globalDate:off
// Rehearses a desktop update from version N to N+1. It starts N, a build made with
// YUNOO_DESKTOP_LOCAL_UPDATE_FEED=1 that reads the mock update feed, opens the seeded thread,
// waits for the update notice, checks once more (it must return quickly with the update still
// downloaded), clicks "Restart to update", then checks that the app comes back
// as N+1 and still shows the thread. With --expect-refusal, N+1 is unsigned: the app must show
// macOS's refusal and keep running N. With --expect-checksum-refusal, N+1's feed carries a wrong
// sha512: the updater must report "sha512 checksum mismatch" and N must keep running. .github/workflows/update-rehearsal.yml runs it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";
import * as Schema from "effect/Schema";
import { chromium, type Browser, type Page } from "playwright-core";
import type { DesktopBridge } from "@yunoo/contracts";

import { appEnvironment, openSeededThread, seedYunooHome } from "./lib/desktop-launch.ts";

declare global {
  interface Window {
    desktopBridge?: DesktopBridge;
  }
}

const STEP_TIMEOUT_MS = 60_000;
// The app checks 30 seconds after launch, then downloads the whole update from the mock feed.
const UPDATE_READY_TIMEOUT_MS = 5 * 60_000;
const RELAUNCH_TIMEOUT_MS = 3 * 60_000;
// A check with the update staged downloads nothing, so it answers in about a feed round trip.
const STAGED_CHECK_TIMEOUT_MS = 10_000;

const { values } = NodeUtil.parseArgs({
  options: {
    executable: { type: "string" },
    "expect-version": { type: "string" },
    "artifacts-dir": { type: "string" },
    "expect-refusal": { type: "boolean", default: false },
    "expect-checksum-refusal": { type: "boolean", default: false },
    // A .deb downloads nothing: the app only announces the update and its apt command.
    "manual-update": { type: "boolean", default: false },
  },
});
const executable = values.executable;
const expectedVersion = values["expect-version"];
if (!executable || !expectedVersion) {
  throw new Error(
    "Usage: rehearse-desktop-update.ts --executable <app> --expect-version <N+1> [--expect-refusal | --expect-checksum-refusal | --manual-update] [--artifacts-dir <dir>]",
  );
}
const artifactsDir = NodePath.resolve(values["artifacts-dir"] ?? "update-rehearsal");

// An update relaunches the app without our arguments or environment, so the workflow also
// exports these where the relaunched app reads them (launchctl setenv on macOS).
const requiredEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set for the update rehearsal.`);
  return value;
};
const yunooHome = requiredEnv("YUNOO_HOME");
const backendPort = requiredEnv("YUNOO_PORT");
requiredEnv("YUNOO_DESKTOP_REMOTE_DEBUGGING_PORT");
requiredEnv("YUNOO_DESKTOP_MOCK_UPDATE_SERVER_PORT");

// Electron writes the DevTools port to DevToolsActivePort in the app's userData folder, which
// app.getPath("appData") holds: https://www.electronjs.org/docs/latest/api/app#appgetpathname
// oxlint-disable-next-line yunoo/no-global-process-runtime -- Standalone Node script with no Effect runtime.
const platform = process.platform;
const appDataDir =
  platform === "win32"
    ? requiredEnv("APPDATA")
    : platform === "darwin"
      ? NodePath.join(NodeOS.homedir(), "Library/Application Support")
      : (process.env.XDG_CONFIG_HOME ?? NodePath.join(NodeOS.homedir(), ".config"));
const devToolsPortFile = NodePath.join(appDataDir, "yunoo", "DevToolsActivePort");

const readDevToolsPort = (): string => {
  const port = NodeFS.readFileSync(devToolsPortFile, "utf8").split("\n", 1)[0]?.trim();
  if (!port) throw new Error(`${devToolsPortFile} names no port.`);
  return port;
};

const decodeDescriptor = Schema.decodeUnknownSync(Schema.Struct({ serverVersion: Schema.String }));

const readServerVersion = async (): Promise<string | null> => {
  try {
    const response = await fetch(`http://127.0.0.1:${backendPort}/.well-known/yunoo/environment`, {
      signal: AbortSignal.timeout(5_000),
    });
    return response.ok ? decodeDescriptor(await response.json()).serverVersion : null;
  } catch {
    return null;
  }
};

const connectToApp = async (timeout: number): Promise<{ browser: Browser; page: Page }> => {
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${readDevToolsPort()}`, {
        timeout: 5_000,
      });
      const context = browser.contexts()[0];
      if (!context) throw new Error("The app exposed no browser context over DevTools.");
      const page =
        context.pages()[0] ?? (await context.waitForEvent("page", { timeout: STEP_TIMEOUT_MS }));
      return { browser, page };
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await NodeTimersPromises.setTimeout(1_000);
    }
  }
};

const screenshot = (page: Page, name: string) =>
  page
    .screenshot({ path: NodePath.join(artifactsDir, name), timeout: 10_000 })
    .then(() => undefined)
    .catch(() => undefined);

NodeFS.mkdirSync(artifactsDir, { recursive: true });
const appLogPath = NodePath.join(artifactsDir, "app.log");
seedYunooHome(yunooHome);
NodeFS.rmSync(devToolsPortFile, { force: true });

const CHECKSUM_ERROR = "sha512 checksum mismatch";

let step = "launching the app";
let lastServerVersion: string | null = null;
let child: NodeChildProcess.ChildProcess | undefined;
let browser: Browser | undefined;
// N must still answer as itself once the update was refused.
const checkStillRuns = async (refused: string) => {
  step = `checking that the app still runs ${lastServerVersion}`;
  const version = await readServerVersion();
  if (
    child === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null ||
    version !== lastServerVersion
  ) {
    throw new Error(`The app should still answer as ${lastServerVersion}, got ${version}.`);
  }
  console.log(`Update rehearsal passed: ${refused} and ${version} stayed open.`);
};
try {
  const appLog = NodeFS.openSync(appLogPath, "a");
  child = NodeChildProcess.spawn(executable, [], {
    stdio: ["ignore", appLog, appLog],
    env: { ...appEnvironment(process.env), YUNOO_TELEMETRY_ENABLED: "false" },
  });
  NodeFS.closeSync(appLog);
  const exited = new Promise<void>((resolve) => child?.once("exit", () => resolve()));

  step = "connecting to the app over DevTools";
  let app = await connectToApp(STEP_TIMEOUT_MS);
  browser = app.browser;
  await openSeededThread(app.page, STEP_TIMEOUT_MS, (next) => {
    step = next;
  });

  step = "reading the server version";
  const startDeadline = Date.now() + STEP_TIMEOUT_MS;
  while ((lastServerVersion = await readServerVersion()) === null && Date.now() < startDeadline) {
    await NodeTimersPromises.setTimeout(1_000);
  }
  if (lastServerVersion === null) throw new Error("The backend never answered.");
  if (lastServerVersion === expectedVersion) {
    throw new Error(`The app already runs ${expectedVersion}; launch the older build.`);
  }
  console.log(`The app runs ${lastServerVersion}.`);

  if (values["manual-update"]) {
    step = `waiting for "Yunoo ${expectedVersion} is available"`;
    await app.page
      .getByText(`Yunoo ${expectedVersion} is available`)
      .waitFor({ timeout: UPDATE_READY_TIMEOUT_MS });
    await screenshot(app.page, "update-available.png");
    console.log(`Update rehearsal passed: the app announced ${expectedVersion}.`);
  } else if (values["expect-refusal"]) {
    // Settings › About shows the updater's error; the desktop app routes with the location hash.
    step = 'waiting for "macOS refused to install the update." in Settings › About';
    await app.page.evaluate(() => {
      window.location.hash = "#/settings/about";
    });
    try {
      await app.page
        .getByText("macOS refused to install the update.")
        .waitFor({ timeout: UPDATE_READY_TIMEOUT_MS });
    } finally {
      await screenshot(app.page, "update-refused.png");
    }
    await checkStillRuns(`macOS refused ${expectedVersion}`);
  } else if (values["expect-checksum-refusal"]) {
    // The updater's error reaches the page through the desktop bridge, as Settings › About shows it.
    step = `waiting for the updater's "${CHECKSUM_ERROR}" error`;
    try {
      await app.page.waitForFunction(
        async (expected) => {
          const state = await window.desktopBridge?.updates?.getState();
          return state?.status === "error" && state.message.includes(expected);
        },
        CHECKSUM_ERROR,
        { timeout: UPDATE_READY_TIMEOUT_MS, polling: 1_000 },
      );
    } finally {
      await screenshot(app.page, "update-refused.png");
    }
    await checkStillRuns(`the updater refused ${expectedVersion} (${CHECKSUM_ERROR})`);
  } else {
    step = `waiting for "Yunoo ${expectedVersion} is ready"`;
    await app.page
      .getByText(`Yunoo ${expectedVersion} is ready`)
      .waitFor({ timeout: UPDATE_READY_TIMEOUT_MS });
    await screenshot(app.page, "update-ready.png");

    // Squirrel.Mac may never fetch the zip it already holds: a check that waited for it would
    // hold the check lock until the app restarts.
    step = "checking for updates again with the update staged";
    const staged = await app.page.evaluate(async (timeout) => {
      const updates = window.desktopBridge?.updates;
      if (!updates) throw new Error("The page has no desktop updates bridge.");
      const deadline = Date.now() + timeout;
      // "is ready" shows before the first check releases its lock; a check then returns at once.
      let before = await updates.getState();
      while (before.lastCheckedAt === null && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        before = await updates.getState();
      }
      // The bridge runs the check in the background and returns at once.
      await updates.check();
      const checkDeadline = Date.now() + timeout;
      let after = await updates.getState();
      while (after.lastCheckedAt === before.lastCheckedAt && Date.now() < checkDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        after = await updates.getState();
      }
      return { before, after };
    }, STAGED_CHECK_TIMEOUT_MS);
    if (staged.after.lastCheckedAt === staged.before.lastCheckedAt) {
      throw new Error(`The check did not finish within ${STAGED_CHECK_TIMEOUT_MS}ms.`);
    }
    if (staged.after.status !== "downloaded" || staged.after.version !== expectedVersion) {
      throw new Error(
        `The check should run and keep ${expectedVersion} downloaded, got ${JSON.stringify(staged.after)}.`,
      );
    }

    step = 'clicking "Restart to update"';
    // The app can quit before the click returns; the next step checks that it quit.
    await app.page
      .getByRole("button", { name: "Restart to update" })
      .first()
      .click()
      .catch(() => undefined);

    step = `waiting for ${lastServerVersion} to quit`;
    await Promise.race([
      exited,
      NodeTimersPromises.setTimeout(STEP_TIMEOUT_MS).then(() => {
        throw new Error(`The app did not quit within ${STEP_TIMEOUT_MS}ms.`);
      }),
    ]);
    await browser.close().catch(() => undefined);
    browser = undefined;

    step = `waiting for the app to come back as ${expectedVersion}`;
    const relaunchDeadline = Date.now() + RELAUNCH_TIMEOUT_MS;
    let relaunched = false;
    for (;;) {
      const version = await readServerVersion();
      if (version !== null) {
        relaunched = true;
        lastServerVersion = version;
      }
      if (version === expectedVersion) break;
      if (Date.now() > relaunchDeadline) {
        throw new Error(
          relaunched
            ? `The app came back as ${lastServerVersion}, not ${expectedVersion}.`
            : `The app did not relaunch within ${RELAUNCH_TIMEOUT_MS}ms.`,
        );
      }
      await NodeTimersPromises.setTimeout(1_000);
    }

    step = "connecting to the relaunched app over DevTools";
    app = await connectToApp(STEP_TIMEOUT_MS);
    browser = app.browser;
    try {
      await openSeededThread(app.page, STEP_TIMEOUT_MS, (next) => {
        step = `${next} after the update`;
      });
    } finally {
      await screenshot(app.page, "after-update.png");
    }
    console.log(
      `Update rehearsal passed: the app came back as ${expectedVersion} with its thread.`,
    );
  }
} catch (error) {
  console.error(`Update rehearsal failed while ${step}.`);
  console.error(error instanceof Error ? error.message : error);
  console.error(`The app stayed at ${lastServerVersion ?? "an unknown version"}.`);
  if (NodeFS.existsSync(appLogPath)) {
    // Each log entry is a header line followed by indented fields such as its component.
    const updaterLines = NodeFS.readFileSync(appLogPath, "utf8")
      .split(/\n(?=\S)/)
      .filter((entry) => entry.includes("component: desktop-updater"))
      .map((entry) => entry.split("\n", 1)[0]);
    console.error("\nLast desktop-updater lines of the app:");
    console.error(updaterLines.slice(-30).join("\n") || "(none)");
  }
  process.exitCode = 1;
} finally {
  const logs = NodePath.join(yunooHome, "userdata/logs");
  if (NodeFS.existsSync(logs)) {
    NodeFS.cpSync(logs, NodePath.join(artifactsDir, "logs"), { recursive: true });
  }
  await browser?.close().catch(() => undefined);
  // Only N is our child; the app an update relaunches belongs to the runner, which ends with the job.
  if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}
