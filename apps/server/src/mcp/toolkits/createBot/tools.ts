import {
  BOT_ACCESSORIES,
  BOT_COLORS,
  BOT_SHAPES,
  BotId,
  OrchestratorMcpFailure,
  RuntimeMode,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as BotCreations from "../../../bots/BotCreations.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/** The colors by the names the app shows. */
export const COLOR_NAMES: { readonly [color in (typeof BOT_COLORS)[number]]: string } = {
  "#38a8f5": "sky",
  "#3fb8a1": "lagoon",
  "#f08a3c": "tangerine",
  "#e05a9c": "pink",
  "#8b5cf6": "violet",
  "#6cbf5c": "meadow",
  "#e5534b": "coral",
  "#e9e4da": "chalk",
  "#f3cb3e": "lemon",
  "#b9d94a": "anise",
  "#a4e6d2": "mint",
  "#c9b5f8": "lilac",
  "#ffb19c": "peach",
  "#b67a56": "earth",
  "#5a78ea": "indigo",
  "#8c9ab0": "slate",
};
const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));

const CreateBotTool = Tool.make("create_bot", {
  description:
    "Create a new bot on the user's team. Only when the user asks you for one in their own message, and only if they allowed you to create bots: call it to know, it says what to tell them. It never gets more rights than you have. The user sees a card with the new bot: say in a sentence what it is for, and repeat every note. It starts nothing by itself. You can't change or delete a bot.",
  parameters: Schema.Struct({
    name: text(64),
    role: text(120).annotate({ description: "What it does, in a few words of your own." }),
    instructions: text(12_000).annotate({
      description: "What it always knows: its job, how it works, what it never does.",
    }),
    shape: Schema.optionalKey(Schema.Literals(BOT_SHAPES)),
    color: Schema.optionalKey(Schema.Literals(Object.values(COLOR_NAMES))),
    accessory: Schema.optionalKey(Schema.Literals(BOT_ACCESSORIES)),
    projects: Schema.optionalKey(
      Schema.Array(text(200)).check(Schema.isMaxLength(50)).annotate({
        description: "Ids of your own projects it works on. None when left out.",
      }),
    ),
    model: Schema.optionalKey(
      text(200).annotate({ description: "The user's default when left out." }),
    ),
    effort: Schema.optionalKey(text(40)),
    permissions: Schema.optionalKey(RuntimeMode.annotate({ description: "Yours when left out." })),
    skills: Schema.optionalKey(
      Schema.Array(text(64)).check(Schema.isMaxLength(50)).annotate({
        description: "Names of skills that already exist.",
      }),
    ),
  }),
  success: Schema.Struct({
    /** What the thread's card shows: clients read these two. */
    createdBot: Schema.Struct({ botId: BotId, name: Schema.String }),
    permissions: RuntimeMode,
    /** The same request had made it already: nothing was created now. */
    alreadyCreated: Schema.Boolean,
    notes: Schema.Array(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BotCreations.BotCreations,
  ],
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  // Offered to a bot without the right too: turned on in a conversation, it works at once, and
  // until then the refusal says where.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessBotThread);

export const CreateBotToolkit = Toolkit.make(CreateBotTool);
