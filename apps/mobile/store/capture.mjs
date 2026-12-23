// Takes the raw captures on an iOS simulator, from a running stage.mjs and showcase Metro.
// It reinstalls the dev client, pairs both staged machines, and walks the app with agent-device.
// Usage: node apps/mobile/store/capture.mjs <stage-out-dir> --udid <simulator> [--metro 8081]
// [--device iphone|ipad] (--device ipad is required with an iPad).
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
const USAGE =
  "usage: capture.mjs <stage-out-dir> --udid <simulator> [--metro 8081] [--device iphone|ipad]";
if (!STAGE_DIR || !UDID) throw new Error(USAGE);
const stage = JSON.parse(NodeFS.readFileSync(NodePath.join(STAGE_DIR, "stage.json"), "utf8"));
const { lang } = stage;
const env = {
  ...process.env,
  DEVELOPER_DIR: process.env.DEVELOPER_DIR ?? "/Applications/Xcode.app/Contents/Developer",
};
// A wrong --device would write one device's captures over the other's.
const simulator = Object.values(
  JSON.parse(
    NodeChildProcess.execFileSync("xcrun", ["simctl", "list", "devices", "-j"], {
      encoding: "utf8",
      env,
    }),
  ).devices,
)
  .flat()
  .find((candidate) => candidate.udid === UDID);
if (!simulator) throw new Error(`No simulator ${UDID}.`);
const IPAD = simulator.deviceTypeIdentifier.includes(".iPad");
if (flag("--device", "iphone") !== (IPAD ? "ipad" : "iphone")) {
  throw new Error(`${simulator.name} needs --device ${IPAD ? "ipad" : "iphone"}. ${USAGE}`);
}
const OUT = NodePath.join(HERE, "raw", lang, ...(IPAD ? ["ipad"] : []));
NodeFS.mkdirSync(OUT, { recursive: true });

// What the app and iOS call the controls this walk presses, by label prefix.
const LABELS = {
  en: {
    environment: "Environment:",
    addEnvironment: "Add environment",
    notifications: "Turn on",
    close: "Close",
    details: "Details",
    hideOneHour: "1 hour",
    inbox: "Inbox",
    tasks: { decision: ["Juno,", "Review PR #42"], working: ["Milo,", "Date picker years"] },
    workRow: "1 thread",
  },
  fr: {
    environment: "Environnement :",
    addEnvironment: "Ajouter un environnement",
    notifications: "Activer",
    close: "Fermer",
    details: "Détails",
    hideOneHour: "1 heure",
    inbox: "Boîte de réception",
    tasks: {
      decision: ["Juno,", "Relire la PR #42"],
      working: ["Milo,", "Années du sélecteur de date"],
    },
    workRow: "1 fil",
  },
}[lang];

// iOS's own "Open in …?" and permission alerts.
const ALERT_BUTTONS = ["Open", "Allow", "Ouvrir", "Autoriser"];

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
  const shown = nodes().map(labelOf).filter(Boolean).join(" | ");
  throw new Error(`Nothing labelled "${prefix}…" appeared on screen. Shown: ${shown}`);
}
let dismissing = false;
const press = async (prefix, where, timeoutMs) => {
  // The notice can come back between two taps and push the screen down: clear it first.
  if (!dismissing) await dismissLoadNotice();
  try {
    await pressOnce(prefix, where, timeoutMs);
  } catch {
    // A ref moving in a transition is refused: look again once it has settled.
    await sleep(2000);
    await pressOnce(prefix, where, timeoutMs);
  }
};
const pressOnce = async (prefix, where, timeoutMs) => {
  const node = await waitFor(prefix, where, timeoutMs);
  // A card with its own chevron button has no tappable spot of its own: tap its left part by coordinates.
  if (IPAD) {
    device(
      "press",
      String(Math.round(node.rect.x + Math.min(60, node.rect.width / 2))),
      String(Math.round(node.rect.y + node.rect.height / 2)),
    );
  } else {
    device("press", `@${node.ref}`);
  }
};
// The iPad's accessibility tree is not stable: the same control comes as a button, a cell or a plain element.
const isButton = (node) => IPAD || node.kind === "button";
const isRow = (node) => IPAD || node.kind === "button" || node.kind === "cell";
const isTab = (node) => node.kind === "button" && node.rect.y > 850;

/** Taps the header's back button until the Bots list shows. */
async function backToBots() {
  if (IPAD) return;
  for (let i = 0; i < 4; i++) {
    const screen = nodes();
    if (screen.some((node) => labelOf(node).startsWith(LABELS.environment))) {
      // The Bots tab shows its list for a moment before it restores the chat it was left on: look again.
      await sleep(2000);
      if (nodes().some((node) => labelOf(node).startsWith(LABELS.environment))) return;
      continue;
    }
    // The leftmost button of the header: the bot's face and name are buttons too.
    const back = screen
      .filter((node) => node.kind === "button" && node.rect.y < 150)
      .sort((a, b) => a.rect.x - b.rect.x)[0];
    if (back) device("press", `@${back.ref}`);
    await sleep(2000);
  }
}

// The load notice, which appears when a staged server finds this Mac overloaded.
const LOAD_NOTICE =
  /overloaded|low on memory|disk space|need attention|surchargé|de mémoire|d’espace disque|presque plein|votre attention/i;

const loadNotice = () =>
  nodes()
    .map(labelOf)
    .find((label) => LOAD_NOTICE.test(label));

/** The demo servers report this Mac's real load: dismiss the notice as a user would. */
async function dismissLoadNotice() {
  dismissing = true;
  try {
    for (let i = 0; i < 3 && loadNotice(); i++) {
      await press(LABELS.details, isButton);
      await press(LABELS.hideOneHour, isButton);
      await sleep(2000);
    }
  } finally {
    dismissing = false;
  }
}

async function capture(name, settleMs = 3000) {
  await sleep(settleMs);
  // Behind a sheet the notice is out of reach: environments() dismisses it before opening one.
  await dismissLoadNotice();
  const notice = loadNotice();
  if (notice) throw new Error(`Not capturing ${name} over "${notice}".`);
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
if (IPAD) {
  // iPadOS 26 draws a window handle in the corner of a windowed app: use full screen apps instead.
  for (const key of ["SBChamoisWindowingEnabled", "SBMedusaMultitaskingEnabled"]) {
    simctl("spawn", UDID, "defaults", "write", "com.apple.springboard", key, "-bool", "false");
  }
}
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
run("vp", ["run", "mobile:install", "ios", UDID], {
  cwd: REPO,
  stdio: "inherit",
  // As in scripts/mobile-showcase.ts: full screen only, in portrait.
  env: IPAD ? { ...env, YUNOO_SHOWCASE_CAPTURE_BUILD: "1" } : env,
});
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

// 1 · the bots of both machines. A tap on a bot opens its main chat: on the iPad it shows on the
// right of the list, so the iPad's first capture waits for it.
await waitFor(LABELS.environment, undefined, 60_000);
await sleep(3000);
if (!IPAD) await capture("01-bots", 2000);
await press(LABELS.tasks.working[0], isButton);
await waitFor(LABELS.workRow);
// 8 · on the iPhone, the main chat has its own capture: the bot's sheet covers it.
await capture(IPAD ? "01-bots" : "08-main-chat", 5000);
// 7 · the bot's sheet, from the work row over the composer.
await press(LABELS.workRow);
await waitFor(LABELS.tasks.working[1]);
await capture("07-bot-sheet");
// 3 and 2 · a thread at work, then one waiting for a merge decision, each from its bot's sheet.
await press(LABELS.tasks.working[1], isRow);
await capture("03-working", 6000);
await backToBots();
await press(LABELS.tasks.decision[0], isButton);
await press(LABELS.workRow);
await press(LABELS.tasks.decision[1], isRow);
await capture("02-decision", 6000);
await backToBots();

async function inbox() {
  await sleep(2000);
  await press(LABELS.inbox, isTab);
  await sleep(2000);
  if (nodes().some((node) => labelOf(node) === LABELS.notifications)) {
    await press(LABELS.notifications, isButton);
    await acceptAlerts(2);
  }
  if (IPAD)
    await press(
      "",
      (node) => node.kind === "button" && labelOf(node).includes(LABELS.tasks.decision[1]),
    );
  await capture("04-inbox", 5000);
}
async function environments() {
  await dismissLoadNotice();
  await press(LABELS.environment, isButton);
  await capture("05-environments");
  await press(LABELS.addEnvironment, isButton);
  // The iPad's sheet cuts its end: scroll it to show the Tailscale note under the address.
  if (IPAD) {
    await sleep(2000);
    device("scroll", "down", "--pixels", "300");
  }
  await capture("06-add-environment");
  if (IPAD) {
    // Both sheets stack: close the top one, then the picker under it.
    for (let round = 0; round < 2; round++) {
      await sleep(3000);
      const closers = nodes().filter((node) => labelOf(node).startsWith(LABELS.close));
      const top = closers.at(-1);
      if (top)
        device(
          "press",
          String(Math.round(top.rect.x + top.rect.width / 2)),
          String(Math.round(top.rect.y + top.rect.height / 2)),
        );
    }
  }
}

if (IPAD) {
  await environments();
  await inbox();
} else {
  // 4 · the inbox, after the notification prompt has been answered.
  await inbox();
  // 5 and 6 · the environment picker, then adding one.
  await press("Bots", isTab);
  await backToBots();
  await environments();
}
device("close");
