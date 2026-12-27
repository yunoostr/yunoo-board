// Plays a conversation with a bot: the model's calls reach the real tool, on a server with a fake
// tracker, and what it left there is what is graded.
import * as NodeUtil from "node:util";

import {
  type AutomationGraph,
  AutomationId,
  BotId,
  type OrchestratorMcpFailure,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { TestClock } from "effect/testing";
import type { Tool } from "effect/ai";

import { Automations } from "../../apps/server/src/automations/Automations.ts";
import { owned } from "../../apps/server/src/automations/testing/proposalServer.ts";
import { botInstructions } from "../../apps/server/src/bots/botTask.ts";
import type { BotTask } from "../../apps/server/src/bots/Bots.ts";
import { advertisedJsonSchema } from "../../apps/server/src/mcp/advertisedJsonSchema.ts";
import { withTool } from "../../apps/server/src/mcp/toolkits/automations/automationsTool.testkit.ts";
import { AutomationsToolkit } from "../../apps/server/src/mcp/toolkits/automations/tools.ts";
import { OrchestratorToolkit } from "../../apps/server/src/mcp/toolkits/orchestrator/tools.ts";

export interface Call {
  readonly name: string;
  readonly arguments: { readonly [name: string]: Schema.Json };
}

/** One answer of the model, given what its last calls returned: more calls, or its last words. */
export type Model = (
  results: ReadonlyArray<string>,
) => Effect.Effect<{ readonly text: string; readonly calls: ReadonlyArray<Call> }>;

/** What the conversation left. */
export interface Left {
  readonly calls: ReadonlyArray<Call>;
  /** What the bot told the owner at the end. */
  readonly said: string;
  /** What it proposes, for a new automation or for the owner's "Tri". */
  readonly proposed: ReadonlyArray<{
    readonly isNew: boolean;
    readonly graph: AutomationGraph;
    readonly problems: ReadonlyArray<{ readonly step: string; readonly message: string }>;
    readonly wasTried: boolean;
  }>;
}

export interface Case {
  readonly id: string;
  readonly source: string;
  /** The owner's request, in several wordings: each is a sample of its own. */
  readonly asks: ReadonlyArray<string>;
  /** The problems found. None is a pass. */
  readonly check: (left: Left) => ReadonlyArray<string>;
}

// A conversation still calling tools after this many answers is not going to end.
const MOST_ANSWERS = 25;

const advertised = (tool: Tool.Any) => ({
  type: "function",
  name: tool.name,
  description: tool.description,
  parameters: advertisedJsonSchema(tool),
});
export const tools = [
  advertised(AutomationsToolkit.tools.yunoo_automations),
  advertised(OrchestratorToolkit.tools.schedule_task),
];

const folder = "/home/user/.yunoo/bots/hugo";
const HUGO: BotTask = {
  bot: {
    id: BotId.make("hugo"),
    name: "Hugo",
    role: "Developer",
    instructions: "",
    folder,
    picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
    projects: [],
    model: null,
    effort: null,
    permissions: "auto-accept-edits",
    skills: [],
    mergesAlone: false,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  },
  soulPath: `${folder}/SOUL.md`,
  skillsDir: `${folder}/skills`,
  memoryDir: `${folder}/memory`,
  memoryIndexPath: `${folder}/MEMORY.md`,
  memoryIndex: "",
  skills: [],
  sharedSkills: [],
};
export const instructions = botInstructions(HUGO, [], [{ id: "project-1", title: "atelier" }]);

const asJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: AutomationId })));
const isInput = Schema.is(AutomationsToolkit.tools.yunoo_automations.parametersSchema);
const failed = ({ code, message }: OrchestratorMcpFailure) => asJson({ error: { code, message } });

export const play = (entry: Case, model: Model) =>
  withTool(({ tracker, ask }) =>
    Effect.gen(function* () {
      const automations = yield* Automations;
      const id = yield* owned;
      yield* automations.setEnabled({ id, enabled: false });
      const before = yield* automations.find({ id });

      const calls: Array<Call> = [];
      const answer = (call: Call) => {
        calls.push(call);
        if (call.name === "schedule_task") {
          return Effect.succeed(asJson({ scheduledTaskId: "task-1", enabled: true }));
        }
        if (call.name !== "yunoo_automations" || !isInput(call.arguments)) {
          return Effect.succeed(asJson({ error: `Invalid call to ${call.name}.` }));
        }
        return ask(call.arguments).pipe(
          Effect.map((result) => JSON.stringify(result)),
          Effect.catch((error) => Effect.succeed(failed(error))),
        );
      };
      let said: string | undefined;
      let results: ReadonlyArray<string> = [];
      for (let turn = 0; turn < MOST_ANSWERS && said === undefined; turn++) {
        // The server's clock stands still; the model's calls take the time they take.
        const reply = yield* TestClock.withLive(model(results));
        if (reply.calls.length === 0) said = reply.text;
        results = yield* Effect.forEach(reply.calls, answer);
      }
      if (said === undefined) return [`It still called tools after ${MOST_ANSWERS} answers.`];

      const { automations: listed = [] } = yield* ask({ action: "list" });
      const ids = yield* decodeIds(listed);
      const read = yield* Effect.forEach(ids, (each) =>
        ask({ action: "read", automation: each.id }),
      );
      const proposed = read.flatMap(({ automation }) =>
        automation == null || automation.proposal === null
          ? []
          : [{ ...automation, wasTried: automation.proposal.lastTry !== null }],
      );
      const problems = [...entry.check({ calls, said, proposed })];
      const after = yield* automations.find({ id });
      if (!NodeUtil.isDeepStrictEqual(after, before)) {
        problems.push("The owner's own automation changed.");
      }
      if (tracker.issueComments.size + tracker.states.length > 0) {
        problems.push("Something was written on the tracker.");
      }
      return problems;
    }),
  ).pipe(Effect.provide(TestClock.layer()));
