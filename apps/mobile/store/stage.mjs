// Demo data for the App Store captures: two fictional machines, "macbook" and "vps", running real
// yunoo servers whose bots, tasks and questions are played by the launch-video kit's fake Claude.
// Usage: node apps/mobile/store/stage.mjs <out-dir> --lang en|fr
// It writes <out-dir>/stage.json (servers and pairing links) and keeps running until stopped.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION,
  WsRpcGroup,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";

import {
  cli,
  createProject,
  prepareHome,
  startEnvironment,
} from "../../../.agents/skills/launch-video/scripts/stage-env.mjs";
import { STAGE_COPY } from "./stage-copy.mjs";

const OUT = process.argv[2] && NodePath.resolve(process.argv[2]);
const lang = process.argv[process.argv.indexOf("--lang") + 1];
const copy = STAGE_COPY[lang];
if (!OUT || !copy) throw new Error("usage: stage.mjs <out-dir> --lang en|fr");
NodeFS.mkdirSync(OUT, { recursive: true });
// A scratch HOME, so neither the servers nor the fake CLI read the developer's agent config.
const FAKE_HOME = NodePath.join(OUT, "user-home");
NodeFS.mkdirSync(FAKE_HOME, { recursive: true });

const MODEL = { instanceId: "claudeAgent", model: "claude-opus-5-5" };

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
  return (method, payload) => Effect.runPromise(client[method](payload));
}

async function stageMachine(machine) {
  const home = NodePath.join(OUT, machine.label);
  prepareHome(home, { label: machine.label, machine: machine.kind, claude: machine.turns });
  const environment = await startEnvironment(home, { env: { HOME: FAKE_HOME } });
  const project = await createProject(environment, machine.project.title, machine.project.files);
  const rpc = await connect(environment);

  const botIds = new Map();
  for (const bot of machine.bots) {
    const created = await rpc("bots.create", {
      name: bot.name,
      role: bot.role,
      picture: { kind: "yunoo", color: bot.color, accessory: bot.accessory },
      projects: [project.projectId],
    });
    botIds.set(bot.name, created.id);
  }
  await rpc("bots.setLayout", {
    ungrouped: [],
    groups: [
      { id: machine.group.toLowerCase(), name: machine.group, botIds: [...botIds.values()] },
    ],
  });

  for (const task of machine.tasks) {
    await rpc("orchestration.launchThread", {
      commandId: crypto.randomUUID(),
      threadId: crypto.randomUUID(),
      projectId: project.projectId,
      title: task.title,
      generateTitle: false,
      modelSelection: MODEL,
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      ...(task.bot ? { botId: botIds.get(task.bot) } : {}),
      initialMessage: { text: task.prompt, attachments: [] },
    });
    // One task at a time, so the fake CLI's turns match their prompts in order.
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  for (const chat of machine.chats ?? []) {
    const { threadId } = await rpc("bots.openMainThread", { id: botIds.get(chat.bot) });
    await rpc("orchestration.dispatchCommand", {
      type: "message.dispatch",
      commandId: crypto.randomUUID(),
      createdBy: "user",
      creationSource: "mobile",
      threadId,
      messageId: crypto.randomUUID(),
      text: chat.prompt,
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    // Let the fake CLI answer before the next message.
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  return { environment, project };
}

const staged = [];
for (const machine of copy.machines) staged.push(await stageMachine(machine));

const stage = {
  lang,
  machines: staged.map(({ environment, project }) => ({
    label: environment.label,
    home: environment.home,
    serverPort: environment.serverPort,
    environmentId: environment.environmentId,
    projectId: project.projectId,
  })),
};
NodeFS.writeFileSync(NodePath.join(OUT, "stage.json"), JSON.stringify(stage, null, 2));
console.log("STAGE_READY", JSON.stringify(stage));
await new Promise(() => {});
