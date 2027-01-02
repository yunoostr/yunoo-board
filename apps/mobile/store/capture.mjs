// Takes raw captures on an iOS simulator, from a running stage.mjs and the capture build of the app
// (see store-captures.yml). run.sh calls it. --set-clock sets this computer's clock to just
// before the time of the status bar, with sudo: only for a throwaway machine, such as a CI runner.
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

/** The first node whose label is `text`, starts with it, or has it, once it shows where `where` says. */
async function waitFor(text, { timeoutMs = 45_000, where = () => true } = {}) {
  const deadline = Date.now() + timeoutMs;
  let shown = [];
  while (Date.now() < deadline) {
    shown = nodes();
    const there = shown.filter(where);
    const found =
      there.find((node) => labelOf(node) === text) ??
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

/** Writes in an empty field. `fill` would first clear it, and at times finds no field to clear. */
async function write(label, text) {
  await press(label);
  device("type", text);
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

const DEMO = stage.scene === "demo";
// The demo keeps its own times, whatever the computer says.
const SETS_CLOCK = process.argv.includes("--set-clock") && !DEMO;

/** What the app calls what the walk touches, as its translations have it. */
const LABELS = {
  en: {
    pages: "Pages",
    more: "More",
    inbox: "Inbox",
    turnOn: "Turn on",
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
    basile: { role: "Release tester", shape: "Pigtails", color: "Lemon", accessory: "Flask" },
    create: "Create Basile",
    settings: "Settings",
    about: "About",
    demo: {
      open: "Try with demo data",
      automation: "Morning test run",
      pull: "Dark mode on the checkout page",
      files: "3 files",
    },
  },
  fr: {
    pages: "Pages",
    more: "Plus",
    inbox: "Boîte de réception",
    turnOn: "Activer",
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
    basile: { role: "Testeur de versions", shape: "Couettes", color: "Citron", accessory: "Fiole" },
    create: "Créer Basile",
    settings: "Paramètres",
    about: "À propos",
    demo: {
      open: "Essayer avec des données de démonstration",
      automation: "Tests du matin",
      pull: "Mode sombre sur la page de paiement",
      files: "3 fichiers",
    },
  },
}[stage.lang];

/** The list of the iPad ends at 330 points. */
const isInDetail = (node) => node.rect.x > 330;

/** Every capture of a scene, and the walk to it from the list of bots. */
const PHONE_WALKS = {
  team: {
    "1-team": async () => {
      await playLiveMoments();
    },
    "5-automations": async () => {
      await press(LABELS.pages);
      await press(LABELS.automations);
      await waitFor(stage.shown.automation);
    },
    "8-ring": async () => {
      await press(LABELS.newMessage);
      await waitFor(LABELS.newBot);
      keyboard("dismiss");
    },
    "7-new-bot": async () => {
      const { role, shape, color, accessory } = LABELS.basile;
      await press(LABELS.newMessage);
      await press(LABELS.newBot);
      await write(LABELS.name, "Basile");
      await write(LABELS.role, role);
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
  /** Not for the listing: what the demo inside the app shows. */
  demo: {
    "demo-automation": async () => {
      await press(LABELS.pages);
      await press(LABELS.automations);
      await press(LABELS.demo.automation);
    },
    "demo-changes": async () => {
      await press(LABELS.pages);
      await press(LABELS.pullRequests);
      await press(LABELS.demo.pull);
      await press(LABELS.demo.files);
      await press("CheckoutPage.tsx");
    },
    "demo-about": async () => {
      await press(LABELS.pages);
      await press(LABELS.settings);
      device("scroll", "down", "--until", `label="${LABELS.about}"`);
      await press(LABELS.about);
    },
  },
};

/** The iPad has its own pages, in two columns. It has none for the messages between bots, and its
 * page for a new message names the machine and the model. */
const IPAD_WALKS = {
  team: {
    "1-team": async () => {
      await playLiveMoments();
      await press("Zoé");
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
      await waitFor("Colette");
      // The Inbox offers notifications until the system has been asked.
      if (nodes().some((node) => labelOf(node) === LABELS.turnOn)) {
        await press(LABELS.turnOn);
        device("alert", "accept");
        await sleep(2000);
      }
      await press("Colette");
      await waitFor(stage.shown.question);
    },
  },
  handoff: {
    "4-handoff": async () => {
      await press("Zoé");
      await waitFor(stage.shown.handoff, { where: isInDetail });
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
  const launch = (...args) => {
    try {
      simctl("terminate", UDID, BUNDLE_ID);
    } catch {}
    run(
      "xcrun",
      // prettier-ignore
      ["simctl", "launch", UDID, BUNDLE_ID, ...args, "--showcaseOrientation", "portrait", "-AppleLanguages", `(${stage.lang})`, "-AppleLocale", stage.lang === "fr" ? "fr_FR" : "en_US"],
      { env: { ...process.env, SIMCTL_CHILD_TZ: stage.timeZone } },
    );
  };
  if (DEMO) {
    launch();
    await press(LABELS.demo.open);
    await waitFor(LABELS.pages, { timeoutMs: 120_000 });
    return;
  }
  const pairing = run(
    process.execPath,
    // prettier-ignore
    ["apps/server/src/bin.ts", "auth", "pairing", "create", "--base-dir", stage.home, "--base-url", `http://127.0.0.1:${stage.serverPort}`, "--ttl", "2h", "--label", "iPhone"],
    { cwd: REPO },
  );
  const pairingUrl = /^Pair URL: (\S+)/m.exec(pairing)?.[1];
  if (!pairingUrl) throw new Error("No pairing URL.");
  launch("--showcasePairingUrl", JSON.stringify([pairingUrl]));
  await waitFor("Zoé", { timeoutMs: 120_000 });
}

simctl("ui", UDID, "appearance", stage.scene === "night" ? "dark" : "light");
// prettier-ignore
simctl("status_bar", UDID, "override", "--time", stage.statusBar.replace(/^0/, ""), "--batteryState", "discharging", "--batteryLevel", "100", "--cellularBars", "4", "--wifiBars", "3");
try {
  simctl("uninstall", UDID, BUNDLE_ID);
} catch {}
simctl("install", UDID, APP);
// The live moments then end before 9:41. Once the session is open, the clock stays as it is:
// agent-device would refuse to press anything until the time it knew comes back.
if (SETS_CLOCK) setClock(stage.scene === "team" ? "09:37" : stage.statusBar);
device("open", BUNDLE_ID, "--platform", "ios", "--udid", UDID);

// One that fails leaves the others their turn, then gets a second one: a run takes long, and a busy
// computer can keep the simulator from answering.
let left = Object.entries(WALKS[stage.scene]);
for (let round = 0; round < 2; round++) {
  const failed = [];
  for (const [name, walk] of left) {
    try {
      await openApp();
      await walk();
      await sleep(3000);
      screenshot(name);
      // The faces blink: two more views to choose from.
      for (const view of [2, 3]) {
        await sleep(1300);
        screenshot(`${name}-view${view}`);
      }
      console.log(`${name}: ${nodes().map(labelOf).filter(Boolean).join(" | ")}`);
    } catch (error) {
      failed.push([name, walk]);
      console.log(`${name} failed: ${error.stderr || error.stack}`);
      screenshot(`debug-${name}`);
    }
  }
  left = failed;
}
try {
  device("close");
} catch {}
if (SETS_CLOCK) run("sudo", ["-n", "systemsetup", "-setusingnetworktime", "on"]);
if (left.length > 0) throw new Error(`Not taken: ${left.map(([name]) => name).join(", ")}`);
