// Demo data for the App Store captures: a real yunoo server whose bots a fake Claude plays.
// Usage: node apps/mobile/store/stage.mjs <out-dir> --lang en|fr --scene <scene> [--web]
// It writes stage.json, plays the live moments once <out-dir>/live exists, then runs until stopped.
// --web also serves the web app, to look at the data without a phone.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  BotYunooPicture,
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION,
  WsRpcGroup,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";

import {
  cli,
  createProject,
  prepareHome,
  startEnvironment,
} from "../../../.agents/skills/launch-video/scripts/stage-env.mjs";
import { HELD_MS, STAGE_COPY } from "./stage-copy.mjs";
import { serveGitHub } from "./stage-github.mjs";

const OUT = process.argv[2] && NodePath.resolve(process.argv[2]);
const argument = (name) => process.argv[process.argv.indexOf(name) + 1];
const lang = argument("--lang");
const scene = argument("--scene");
const copy = STAGE_COPY[lang];
const staged = copy?.scenes[scene];
if (!OUT || !staged) {
  throw new Error("usage: stage.mjs <out-dir> --lang en|fr --scene <scene> [--web]");
}
const { moments = [], automations = [], notes = {}, pull, statusBar = "09:41" } = staged;
const WEB = process.argv.includes("--web");
NodeFS.mkdirSync(OUT, { recursive: true });
// A scratch HOME, so neither the servers nor the fake CLI read the developer's agent config.
const FAKE_HOME = NodePath.join(OUT, "user-home");
NodeFS.mkdirSync(FAKE_HOME, { recursive: true });

async function connect(environment) {
  const bearer = cli(environment.home, [
    "auth",
    "session",
    "issue",
    "--token-only",
    "--label",
    "store-captures",
  ]).trim();
  const response = await fetch(`${environment.origin}/api/auth/websocket-ticket`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${bearer}`,
      [ORCHESTRATION_PROTOCOL_HEADER]: String(ORCHESTRATION_PROTOCOL_VERSION),
    },
  });
  const { ticket } = await response.json();
  const url = `${environment.origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}&wsTicket=${encodeURIComponent(ticket)}`;
  const scope = Effect.runSync(Scope.make());
  const client = await Effect.runPromise(
    Effect.gen(function* () {
      const protocol = yield* Layer.build(
        RpcClient.layerProtocolSocket().pipe(
          Layer.provide(Socket.layerWebSocket(url)),
          Layer.provide(RpcSerialization.layerJson),
          Layer.provide(Socket.layerWebSocketConstructorGlobal),
        ),
      );
      return yield* RpcClient.make(WsRpcGroup).pipe(Effect.provideContext(protocol));
    }).pipe(Scope.provide(scope)),
  );
  return {
    rpc: (method, payload) => Effect.runPromise(client[method](payload)),
    /** What a subscription sends first. */
    first: async (method) =>
      Option.getOrThrow(await Effect.runPromise(Stream.runHead(client[method]({})))),
  };
}

const MINUTE = 60_000;

/** Minutes since midnight in a time zone. */
const minutesIn = (timeZone, at = Date.now()) => {
  const [hour, minute] = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(at)
    .split(":");
  return Number(hour) * 60 + Number(minute);
};

// The app runs in a time zone where it is a little later than its status bar says: "today" and the
// hours of the messages then fit the status bar, whenever the captures are taken.
const STATUS_BAR = Number(statusBar.slice(0, 2)) * 60 + Number(statusBar.slice(3));
const timeZone = Intl.supportedValuesOf("timeZone")
  .filter((zone) => zone.includes("/") && !zone.startsWith("Etc/"))
  .map((zone) => ({ zone, late: (minutesIn(zone) - STATUS_BAR + 24 * 60) % (24 * 60) }))
  .sort((a, b) => a.late - b.late)[0].zone;

/** The time of a moment, before now. */
const timeOf = ({ at, day = 0 }) => {
  const [hour, minute] = at.split(":").map(Number);
  const now = Date.now();
  return now - (minutesIn(timeZone, now) - hour * 60 - minute) * MINUTE + day * 24 * 60 * MINUTE;
};

const CLOCK = NodePath.join(OUT, "clock-offset");
const setClock = (at) => NodeFS.writeFileSync(CLOCK, String(at === null ? 0 : at - Date.now()));

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What the fake CLI logs once a moment has played: its question, its held command or its end. */
const endOf = ({ steps, turns = [] }) => {
  const last = [...steps, ...turns.flatMap((turn) => turn.steps)].at(-1);
  if (last.ask) return '"subtype":"can_use_tool"';
  return last.ms === HELD_MS
    ? JSON.stringify(last.bash)
    : `"num_turns":1,"result":${JSON.stringify(last.text)}`;
};

async function played(moment, since) {
  const end = endOf(moment);
  for (let i = 0; i < 120; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const lines = NodeFS.existsSync(LOG) ? NodeFS.readFileSync(LOG, "utf8").slice(since) : "";
    if (lines.split("\n").some((line) => line.startsWith("out ") && line.includes(end))) {
      // The server still has to store what the CLI said last.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return;
    }
  }
  throw new Error(`${moment.bot}'s message "${moment.prompt}" got no answer; see ${LOG}`);
}

const HOME = NodePath.join(OUT, "home");
prepareHome(HOME, {
  label: "Studio",
  // What the owner says first, as it can hold the words of a mail; then the last mails first, as a
  // reply carries the subject of what it answers.
  claude: [
    ...moments.map(({ prompt, steps }) => ({ on: prompt, steps })),
    ...moments.flatMap(({ turns = [] }) => turns.toReversed()),
  ].map(({ on, steps }) => ({ match: escaped(on), steps })),
});
const github = await serveGitHub({
  home: HOME,
  userHome: FAKE_HOME,
  workspace: NodePath.join(HOME, "workspaces", copy.project.title),
});
const environment = await startEnvironment(HOME, {
  web: WEB,
  env: {
    HOME: FAKE_HOME,
    STAGE_CLOCK_FILE: CLOCK,
    NODE_OPTIONS: `--import=${new URL("./stage-clock.mjs", import.meta.url).href}`,
  },
});
const project = await createProject(environment, copy.project.title, copy.project.files);
const isoOf = (at) => new Date(timeOf(at)).toISOString();
github.publish(pull && { ...pull, openedAt: isoOf(pull.opened), reviewedAt: isoOf(pull.reviewed) });
const { rpc, first } = await connect(environment);

const pictureOf = Schema.decodeSync(BotYunooPicture);
const botIds = new Map();
for (const { id, name, role, ...look } of copy.bots) {
  const created = await rpc("bots.create", {
    name,
    role,
    picture: pictureOf({ kind: "yunoo", color: look.color, accessory: look.accessory, look }),
    projects: [project.projectId],
  });
  botIds.set(id, created.id);
}
// The server's own space, under the studio's name: nothing then shows the name of the machine.
await rpc("spaces.update", {
  id: (await first("spaces.subscribe")).spaces.find((space) => space.isDefault).id,
  name: copy.space,
  image: `data:image/png;base64,${NodeFS.readFileSync(new URL("./pottery-studio.png", import.meta.url)).toString("base64")}`,
});
await rpc("bots.setLayout", { ungrouped: [...botIds.values()], groups: [] });

// The index and its notes, as the bot's own "remember" tool writes them.
for (const [bot, lines] of Object.entries(notes)) {
  const { folder } = await rpc("bots.get", { id: botIds.get(bot) });
  NodeFS.mkdirSync(NodePath.join(folder, "memory"), { recursive: true });
  const index = lines.map(([date, title], i) => {
    const path = `memory/${date}-note-${i + 1}.md`;
    NodeFS.writeFileSync(NodePath.join(folder, path), `# ${title}\n`);
    return `- ${date} [${title}](${path})`;
  });
  NodeFS.writeFileSync(NodePath.join(folder, "MEMORY.md"), `${index.join("\n")}\n`);
}

const LOG = NodePath.join(HOME, "fake-claude.log");
async function play(moment) {
  const since = NodeFS.existsSync(LOG) ? NodeFS.readFileSync(LOG, "utf8").length : 0;
  setClock(moment.live ? null : timeOf(moment));
  // The server reads the new time at most 50 ms later.
  await new Promise((resolve) => setTimeout(resolve, 200));
  const { threadId } = await rpc("bots.openMainThread", { id: botIds.get(moment.bot) });
  await rpc("orchestration.dispatchCommand", {
    type: "message.dispatch",
    commandId: crypto.randomUUID(),
    createdBy: "user",
    creationSource: "mobile",
    threadId,
    messageId: crypto.randomUUID(),
    text: moment.prompt,
    attachments: [],
    dispatchMode: { type: "start_immediately" },
  });
  await played(moment, since);
  if (moment.read) {
    await rpc("orchestration.dispatchCommand", {
      type: "thread.visit",
      commandId: crypto.randomUUID(),
      threadId,
      visitedAt: new Date((moment.live ? Date.now() : timeOf(moment)) + MINUTE).toISOString(),
    });
  }
}

for (const moment of moments) if (!moment.live) await play(moment);
setClock(null);
// The server reads the new time at most 50 ms later.
await new Promise((resolve) => setTimeout(resolve, 200));

/** From now to 9:00 on the 1st of next month. */
const minutesToNextMonth = () => {
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", { timeZone })
    .format(Date.now())
    .split("-")
    .map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate() - day + 1;
  return days * 24 * 60 + 9 * 60 - minutesIn(timeZone);
};

for (const { bot, name, trigger } of automations) {
  const watches = trigger.type === "issueOpened" || trigger.type === "pullRequestOpened";
  const created = await rpc("automations.create", {
    name,
    graph: {
      trigger: {
        ...trigger,
        ...(trigger.type === "time" ? { timeZone } : {}),
        ...(trigger.type === "interval" ? { everyMinutes: minutesToNextMonth() } : {}),
        ...(watches ? { project: project.projectId } : {}),
      },
      steps: [
        { id: "work", title: name, type: "bot", bot: botIds.get(bot), brief: [{ text: name }] },
      ],
      links: [{ from: "trigger", to: "work" }],
    },
  });
  await rpc("automations.publish", {
    id: created.id,
    baseVersion: null,
    revision: created.draft.revision,
  });
  await rpc("automations.setEnabled", { id: created.id, enabled: true });
}
// The server gives them their next run a moment later, from its clock of then.
for (let i = 0; automations.length > 0; i++) {
  const { automations: listed } = await rpc("automations.list", {});
  const timed = automations.filter(({ trigger }) => ["time", "interval"].includes(trigger.type));
  if (listed.filter(({ nextRunAt }) => nextRunAt).length === timed.length) break;
  if (i === 120) throw new Error("The automations have no next run.");
  await new Promise((resolve) => setTimeout(resolve, 500));
}

const stage = {
  lang,
  scene,
  statusBar,
  shown: copy.shown,
  timeZone,
  home: environment.home,
  serverPort: environment.serverPort,
  ...(WEB ? { webOrigin: environment.webOrigin } : {}),
};
NodeFS.writeFileSync(NodePath.join(OUT, "stage.json"), JSON.stringify(stage, null, 2));
console.log("STAGE_READY", JSON.stringify(stage));

while (!NodeFS.existsSync(NodePath.join(OUT, "live"))) {
  await new Promise((resolve) => setTimeout(resolve, 200));
}
for (const moment of moments) if (moment.live) await play(moment);
NodeFS.writeFileSync(NodePath.join(OUT, "live-done"), "");
console.log("STAGE_LIVE");
await new Promise(() => {});
