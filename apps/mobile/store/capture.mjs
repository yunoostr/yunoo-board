// Takes raw captures on an iOS simulator, from a running stage.mjs and the capture build of the app
// (see store-captures.yml). run.sh calls it. --set-clock sets this computer's clock to 9:39 before
// the live moments, with sudo: only for a throwaway machine, such as a CI runner.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const REPO = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../../..");
const AGENT_DEVICE = NodePath.join(REPO, "scripts/node_modules/.bin/agent-device");
const BUNDLE_ID = "dev.yunoo.app";
const SESSION = "store-captures";

const flag = (name) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};
const STAGE_DIR = process.argv[2] && NodePath.resolve(process.argv[2]);
const UDID = flag("--udid");
const APP = flag("--app");
const OUT = flag("--out");
const IPAD = flag("--device") === "ipad";
if (!STAGE_DIR || !UDID || !APP || !OUT) {
  throw new Error(
    "usage: capture.mjs <stage-out-dir> --udid <simulator> --app <Yunoo.app> --out <dir> [--device ipad] [--set-clock]",
  );
}
const stage = JSON.parse(NodeFS.readFileSync(NodePath.join(STAGE_DIR, "stage.json"), "utf8"));
NodeFS.mkdirSync(OUT, { recursive: true });

const run = (command, args, options = {}) =>
  NodeChildProcess.execFileSync(command, args, { encoding: "utf8", ...options });
const simctl = (...args) => run("xcrun", ["simctl", ...args]);
const device = (...args) =>
  run(AGENT_DEVICE, [...args, "--session", SESSION], { timeout: 300_000 });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const screenshot = (name) => {
  simctl("io", UDID, "screenshot", NodePath.join(OUT, `${name}.png`));
  console.log(`captured ${stage.lang}/${name}.png`);
};

// A snapshot can fail while the app starts: read it as empty.
const nodes = () => {
  try {
    return JSON.parse(device("snapshot", "-i", "--json")).data.nodes;
  } catch (error) {
    console.log(`snapshot failed: ${String(error.message).slice(0, 400)}`);
    return [];
  }
};
const labelOf = (node) => node.label ?? node.identifier ?? "";

/** The first node whose label starts with `text`, or has it, once it shows where `where` says. */
async function waitFor(text, { timeoutMs = 45_000, where = () => true } = {}) {
  const deadline = Date.now() + timeoutMs;
  let shown = [];
  while (Date.now() < deadline) {
    shown = nodes();
    const there = shown.filter(where);
    const found =
      there.find((node) => labelOf(node).startsWith(text)) ??
      there.find((node) => labelOf(node).includes(text));
    if (found) return found;
    await sleep(1000);
  }
  throw new Error(
    `Nothing labelled "${text}" appeared. Shown: ${shown.map(labelOf).filter(Boolean).join(" | ")}`,
  );
}

async function press(text, where) {
  device("press", `@${(await waitFor(text, { where })).ref}`);
  await sleep(1500);
}

async function fill(label, text) {
  device("fill", `@${(await waitFor(label)).ref}`, text);
  await sleep(500);
}

function keyboard(action) {
  try {
    device("keyboard", action);
  } catch (error) {
    console.log(`keyboard: ${String(error.stderr || error.message).slice(0, 300)}`);
  }
}

/** Sets this computer's clock to a time of the stage's day, without the network setting it back. */
function setClock(time) {
  const zoned = (options) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: stage.timeZone, hourCycle: "h23", ...options });
  const [hour, minute, second] = zoned({ hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .format(Date.now())
    .split(":")
    .map(Number);
  const [toHour, toMinute] = time.split(":").map(Number);
  const late = (hour - toHour) * 3600 + (minute - toMinute) * 60 + second;
  run("sudo", ["-n", "systemsetup", "-setusingnetworktime", "off"]);
  const to = new Date(Date.now() - late * 1000).toISOString();
  run("sudo", [
    "-n",
    "date",
    "-u",
    to.slice(5, 16).replace(/[-T:]/g, "") + to.slice(0, 4) + "." + to.slice(17, 19),
  ]);
  console.log(`clock set ${late} s back`);
}

/** Plays the moments stage.mjs kept for when the app is open. */
async function playLiveMoments() {
  NodeFS.writeFileSync(NodePath.join(STAGE_DIR, "live"), "");
  for (let i = 0; i < 240; i++) {
    if (NodeFS.existsSync(NodePath.join(STAGE_DIR, "live-done"))) return;
    await sleep(250);
  }
  throw new Error("stage.mjs did not finish its live moments.");
}

const SETS_CLOCK = process.argv.includes("--set-clock");

/** What the app calls what the walk touches, as its translations have it. */
const LABELS = {
  en: {
    pages: "Pages",
    more: "More",
    inbox: "Inbox",
    newChat: "New chat",
    botSettings: "Bot settings",
    pullRequests: "Pull requests",
    automations: "Automations",
    team: "The team",
    memory: "Memory",
    exchanges: "Messages between bots",
    newMessage: "New message",
    newBot: "New bot",
    name: "Its name",
    role: "Its role",
    shape: "Shape",
    color: "Color",
    accessory: "Accessory",
    basile: { role: "Kiln keeper", shape: "Pigtails", color: "Lemon", accessory: "Flask" },
    create: "Create Basile",
  },
  fr: {
    pages: "Pages",
    more: "Plus",
    inbox: "Boîte de réception",
    newChat: "Nouvelle discussion",
    botSettings: "Réglages du bot",
    pullRequests: "Pull requests",
    automations: "Automatisations",
    team: "L’équipe",
    memory: "Mémoire",
    exchanges: "Échanges entre bots",
    newMessage: "Nouveau message",
    newBot: "Nouveau bot",
    name: "Son nom",
    role: "Son rôle",
    shape: "Forme",
    color: "Couleur",
    accessory: "Accessoire",
    basile: { role: "Gardien du four", shape: "Couettes", color: "Citron", accessory: "Fiole" },
    create: "Créer Basile",
  },
}[stage.lang];

const isInDetail = (node) => node.rect.x > 400;

/** Every capture of a scene, and the walk to it from the list of bots. */
const PHONE_WALKS = {
  team: {
    "1-team": async () => {
      if (SETS_CLOCK) setClock("09:39");
      await playLiveMoments();
    },
    "8-ring": async () => {
      await press(LABELS.newMessage);
      await waitFor(LABELS.newBot);
      keyboard("dismiss");
    },
    "5-automations": async () => {
      await press(LABELS.pages);
      await press(LABELS.automations);
      await waitFor(stage.shown.automation);
    },
    "7-new-bot": async () => {
      const { role, shape, color, accessory } = LABELS.basile;
      await press(LABELS.newMessage);
      await press(LABELS.newBot);
      await fill(LABELS.name, "Basile");
      await fill(LABELS.role, role);
      keyboard("enter");
      await press(shape);
      await press(LABELS.color);
      await press(color);
      await press(LABELS.accessory);
      await press(accessory);
      await press(LABELS.shape);
      await waitFor(LABELS.create);
    },
    "6-memory": async () => {
      await press(LABELS.pages);
      await press(LABELS.team);
      await press("Nour");
      await press(LABELS.memory);
      await waitFor(stage.shown.note);
    },
  },
  work: {
    "2-decide": async () => {
      await press("Colette");
      await waitFor(stage.shown.question);
    },
  },
  mail: {
    "4-handoff": async () => {
      await press(LABELS.pages);
      await press(LABELS.team);
      await press("Zoé");
      await press(LABELS.exchanges);
      await waitFor(stage.shown.exchange);
    },
  },
  night: {
    "3-night": async () => {
      await press(LABELS.pages);
      await press(LABELS.pullRequests);
      await press(stage.shown.pull);
      await waitFor("+254");
    },
  },
};

/** The iPad has its own pages, in two columns: it has none for the messages between bots. */
const IPAD_WALKS = {
  team: {
    "1-team": async () => {
      if (SETS_CLOCK) setClock("09:39");
      await playLiveMoments();
      await press("Zoé");
    },
    "8-ring": async () => {
      await press(LABELS.newChat);
      await waitFor(LABELS.newBot);
    },
    "5-automations": async () => {
      await press(LABELS.more);
      await press(LABELS.automations);
      await waitFor(stage.shown.automation);
    },
    "6-memory": async () => {
      await press("Nour");
      await press("Nour", isInDetail);
      await press(LABELS.botSettings);
      await press(LABELS.memory);
      await waitFor(stage.shown.note);
    },
  },
  work: {
    "2-decide": async () => {
      await press(LABELS.inbox);
      await press("Colette");
      await waitFor(stage.shown.question);
    },
  },
  mail: {
    "4-handoff": async () => {
      await press("Zoé");
      await sleep(3000);
    },
  },
  night: {
    "3-night": async () => {
      await press(LABELS.more);
      await press(LABELS.pullRequests);
      await press(stage.shown.pull);
      await waitFor("+254");
    },
  },
};
const WALKS = IPAD ? IPAD_WALKS : PHONE_WALKS;

/** Opens the app anew on the list of bots. Each launch of a showcase build empties its keychain, and
 * a pairing link works once. */
async function openApp() {
  const pairing = run(
    process.execPath,
    // prettier-ignore
    ["apps/server/src/bin.ts", "auth", "pairing", "create", "--base-dir", stage.home, "--base-url", `http://127.0.0.1:${stage.serverPort}`, "--ttl", "2h", "--label", "iPhone"],
    { cwd: REPO },
  );
  const pairingUrl = /^Pair URL: (\S+)/m.exec(pairing)?.[1];
  if (!pairingUrl) throw new Error("No pairing URL.");
  try {
    simctl("terminate", UDID, BUNDLE_ID);
  } catch {}
  run(
    "xcrun",
    // prettier-ignore
    ["simctl", "launch", UDID, BUNDLE_ID, "--showcasePairingUrl", JSON.stringify([pairingUrl]), "--showcaseOrientation", "portrait", "-AppleLanguages", `(${stage.lang})`, "-AppleLocale", stage.lang === "fr" ? "fr_FR" : "en_US"],
    { env: { ...process.env, SIMCTL_CHILD_TZ: stage.timeZone } },
  );
  await waitFor("Zoé", { timeoutMs: 120_000 });
}

simctl("ui", UDID, "appearance", stage.scene === "night" ? "dark" : "light");
// prettier-ignore
simctl("status_bar", UDID, "override", "--time", stage.statusBar.replace(/^0/, ""), "--batteryState", "charged", "--batteryLevel", "100", "--cellularBars", "4", "--wifiBars", "3");
try {
  simctl("uninstall", UDID, BUNDLE_ID);
} catch {}
simctl("install", UDID, APP);
if (SETS_CLOCK) setClock(stage.statusBar);
device("open", BUNDLE_ID, "--platform", "ios", "--udid", UDID);

// One that fails leaves the others their turn: a run takes long.
const failed = [];
for (const [name, walk] of Object.entries(WALKS[stage.scene])) {
  try {
    await openApp();
    await walk();
    await sleep(3000);
    screenshot(name);
    console.log(`${name}: ${nodes().map(labelOf).filter(Boolean).join(" | ")}`);
  } catch (error) {
    failed.push(name);
    console.log(`${name} failed: ${error.stderr || error.stack}`);
    screenshot(`debug-${name}`);
  }
}
try {
  device("close");
} catch {}
if (SETS_CLOCK) run("sudo", ["-n", "systemsetup", "-setusingnetworktime", "on"]);
if (failed.length > 0) throw new Error(`Not taken: ${failed.join(", ")}`);
