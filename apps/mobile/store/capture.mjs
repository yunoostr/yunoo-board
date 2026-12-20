// Takes the six raw captures of the store series on an iOS simulator, from a running stage.mjs and
// a running `vp run showcase` Metro. It reinstalls the dev client (no saved connections), pairs
// both staged machines, and walks the app with agent-device.
// Usage: node apps/mobile/store/capture.mjs <stage-out-dir> --udid <simulator> [--metro 8081]
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const REPO = NodePath.resolve(HERE, "../../..");
const AGENT_DEVICE = NodePath.join(REPO, "scripts/node_modules/.bin/agent-device");
const APP = "dev.yunoo.app.dev";
const SESSION = "store-captures";

const flag = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
};
const STAGE_DIR = process.argv[2] && NodePath.resolve(process.argv[2]);
const UDID = flag("--udid");
const METRO_PORT = flag("--metro", "8081");
if (!STAGE_DIR || !UDID) throw new Error("usage: capture.mjs <stage-out-dir> --udid <simulator>");
const stage = JSON.parse(NodeFS.readFileSync(NodePath.join(STAGE_DIR, "stage.json"), "utf8"));
const { lang } = stage;
const OUT = NodePath.join(HERE, "raw", lang);
NodeFS.mkdirSync(OUT, { recursive: true });

// What the app and iOS call the controls this walk presses, by label prefix.
const LABELS = {
  en: {
    environment: "Environment:",
    addEnvironment: "Add environment",
    notifications: "Turn on",
    tasks: { decision: ["Juno,", "Review PR #42"], working: ["Milo,", "Date picker years"] },
  },
  fr: {
    environment: "Environnement :",
    addEnvironment: "Ajouter un environnement",
    notifications: "Activer",
    tasks: {
      decision: ["Juno,", "Relire la PR #42"],
      working: ["Milo,", "Années du sélecteur de date"],
    },
  },
}[lang];

// iOS's own "Open in …?" and permission alerts.
const ALERT_BUTTONS = ["Open", "Allow", "Ouvrir", "Autoriser"];

const env = {
  ...process.env,
  DEVELOPER_DIR: process.env.DEVELOPER_DIR ?? "/Applications/Xcode.app/Contents/Developer",
};
const run = (command, args, options = {}) =>
  NodeChildProcess.execFileSync(command, args, { encoding: "utf8", env, ...options });
const simctl = (...args) => run("xcrun", ["simctl", ...args]);
const device = (...args) => run(AGENT_DEVICE, [...args, "--session", SESSION]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A snapshot can fail while the app relaunches or an alert comes and goes: read it as empty.
const nodes = () => {
  try {
    return JSON.parse(device("snapshot", "-i", "--json")).data.nodes;
  } catch {
    return [];
  }
};
const labelOf = (node) => node.label ?? node.identifier ?? "";

/** The first node whose label starts with `prefix` and passes `where`, once it shows. */
async function waitFor(prefix, where = () => true, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = nodes().find((node) => labelOf(node).startsWith(prefix) && where(node));
    if (found) return found;
    await sleep(1000);
  }
  throw new Error(`Nothing labelled "${prefix}…" appeared on screen.`);
}
const press = async (prefix, where, timeoutMs) =>
  device("press", `@${(await waitFor(prefix, where, timeoutMs)).ref}`);
const isButton = (node) => node.kind === "button";
const isRow = (node) => node.kind === "button" || node.kind === "cell";
const isTab = (node) => node.kind === "button" && node.rect.y > 850;

/** Taps the header's back button until the Bots list shows. */
async function backToBots() {
  for (let i = 0; i < 4; i++) {
    const screen = nodes();
    if (screen.some((node) => labelOf(node).startsWith(LABELS.environment))) return;
    const back = screen.find((node) => node.kind === "button" && node.rect.y < 150);
    if (back) device("press", `@${back.ref}`);
    await sleep(2000);
  }
}

async function capture(name, settleMs = 3000) {
  await sleep(settleMs);
  simctl("io", UDID, "screenshot", NodePath.join(OUT, `${name}.png`));
  console.log(`captured ${lang}/${name}.png`);
}

/** Answers iOS's "Open in …?" and permission alerts while they keep coming. */
async function acceptAlerts(rounds = 4) {
  for (let i = 0; i < rounds; i++) {
    await sleep(2500);
    const alert = nodes().find(
      (node) => node.kind === "button" && ALERT_BUTTONS.includes(labelOf(node)),
    );
    if (alert) device("press", `@${alert.ref}`);
  }
}

// A fresh app in the capture's language, dark, with Apple's status bar.
simctl("spawn", UDID, "defaults", "write", "-g", "AppleLanguages", "-array", lang);
simctl("spawn", UDID, "defaults", "write", "-g", "AppleLocale", lang === "fr" ? "fr_FR" : "en_US");
// iOS reads its language at boot.
try {
  device("close");
} catch {}
try {
  simctl("shutdown", UDID);
} catch {}
simctl("boot", UDID);
simctl("bootstatus", UDID, "-b");
simctl("ui", UDID, "appearance", "dark");
// prettier-ignore
simctl("status_bar", UDID, "override", "--time", "9:41", "--batteryState", "charged", "--batteryLevel", "100", "--cellularBars", "4", "--wifiBars", "3");
try {
  simctl("uninstall", UDID, APP);
} catch {}
run("vp", ["run", "mobile:install", "ios", UDID], { cwd: REPO, stdio: "inherit" });
simctl(
  "launch",
  UDID,
  APP,
  "--initialUrl",
  `http://127.0.0.1:${METRO_PORT}?disableOnboarding=1&disableFab=1&disableAutoLaunch=1`,
);
device("open", APP, "--platform", "ios", "--udid", UDID);
await sleep(20_000);

for (const machine of stage.machines) {
  const output = run(
    "node",
    [
      "apps/server/src/bin.ts",
      "auth",
      "pairing",
      "create",
      "--base-dir",
      machine.home,
      "--base-url",
      `http://127.0.0.1:${machine.serverPort}`,
      "--ttl",
      "15m",
      "--label",
      "iPhone",
    ],
    { cwd: REPO, env: { ...env, YUNOO_ENVIRONMENT_LABEL: machine.label } },
  );
  const pairingUrl = /^Pair URL: (\S+)/m.exec(output)?.[1];
  if (!pairingUrl) throw new Error(`No pairing URL for ${machine.label}.`);
  const query = new URLSearchParams({ pairingUrl, autoConnect: "1" });
  simctl("openurl", UDID, `yunoo-dev://connections/new?${query}`);
  await acceptAlerts();
}

// 1 · the bots of both machines.
await waitFor(LABELS.environment, isButton, 60_000);
await capture("01-bots", 5000);

// 2 and 3 · a bot waiting for a merge decision, then one at work.
for (const [name, [bot, task]] of [
  ["02-decision", LABELS.tasks.decision],
  ["03-working", LABELS.tasks.working],
]) {
  await press(bot, isButton);
  await press(task, isRow);
  // A tap during the bot page's entry animation can be lost: tap again while the row still shows.
  await sleep(3000);
  if (nodes().some((node) => labelOf(node).startsWith(task) && isRow(node))) {
    await press(task, isRow);
  }
  await capture(name, 6000);
  await backToBots();
}

// 4 · the inbox, after the notification prompt has been answered.
await press("Inbox", isTab);
await sleep(2000);
if (nodes().some((node) => labelOf(node) === LABELS.notifications)) {
  await press(LABELS.notifications, isButton);
  await acceptAlerts(2);
}
await capture("04-inbox");

// 5 and 6 · the environment picker, then adding one.
await press("Bots", isTab);
await backToBots();
await press(LABELS.environment, isButton);
await capture("05-environments");
await press(LABELS.addEnvironment, isButton);
await capture("06-add-environment");
device("close");
