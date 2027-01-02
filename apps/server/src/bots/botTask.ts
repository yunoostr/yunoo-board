import {
  type Bot,
  type ModelSelection,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  ProviderDriverKind,
  type RuntimeMode,
  type ServerProvider,
  type ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { runtimeModeRank } from "../mcp/delegatedTaskModes.ts";
import type { BotTask } from "./Bots.ts";

export class BotLaunchRejectedError extends Schema.TaggedError<BotLaunchRejectedError>()(
  "BotLaunchRejectedError",
  { message: Schema.String },
) {}

export const MAIN_THREAD_PREFIX = "bot-main:";
/** Whether a thread was opened as a bot's main chat, even of a bot whose file cannot be read. */
export const isBotMainThreadId = (threadId: ThreadId) => threadId.startsWith(MAIN_THREAD_PREFIX);

/** Only these drivers take the bot's prompt, skills and memory folder. */
export const BOT_DRIVERS: ReadonlySet<ProviderDriverKind> = new Set([
  ProviderDriverKind.make("claudeAgent"),
  ProviderDriverKind.make("codex"),
  ProviderDriverKind.make("omp"),
]);

/** The ids Claude and Codex give their effort setting, for models that don't mark it. */
const EFFORT_OPTION_IDS: ReadonlySet<string> = new Set(["effort", "reasoningEffort"]);

/** The bot's model and effort, or `fallback` with the bot's effort when it has no model. */
export const botModelSelection = Effect.fn("botModelSelection")(function* (
  bot: Pick<Bot, "name" | "model" | "effort">,
  fallback: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
) {
  const base: ModelSelection = bot.model ?? fallback;
  const provider = providers.find((candidate) => candidate.instanceId === base.instanceId);
  if (provider === undefined) {
    return yield* new BotLaunchRejectedError({
      message: `${bot.name}'s provider (${base.instanceId}) isn't set up on this server.`,
    });
  }
  if (!BOT_DRIVERS.has(provider.driver)) {
    return yield* new BotLaunchRejectedError({
      message: "Bots run on Claude, Codex or OhMyPi for now.",
    });
  }
  let modelSelection = base;
  if (bot.effort !== null) {
    const effort = provider.models
      .find((model) => model.slug === base.model)
      ?.capabilities?.optionDescriptors?.find(
        (descriptor) =>
          descriptor.type === "select" &&
          (descriptor.role === "reasoning" || EFFORT_OPTION_IDS.has(descriptor.id)),
      );
    if (effort?.type !== "select") {
      return yield* new BotLaunchRejectedError({
        message: `${base.model} has no effort setting. Clear ${bot.name}'s effort or pick another model.`,
      });
    }
    if (!effort.options.some((option) => option.id === bot.effort)) {
      return yield* new BotLaunchRejectedError({
        message: `${base.model} has no "${bot.effort}" effort. Pick another effort for ${bot.name}.`,
      });
    }
    modelSelection = {
      ...base,
      options: [
        ...(base.options ?? []).filter((option) => option.id !== effort.id),
        { id: effort.id, value: bot.effort },
      ],
    };
  }
  return modelSelection;
});

/**
 * A bot's task runs with the bot's model, effort and permissions, in a worktree of its own. A
 * `ceiling` narrows the permissions, as another bot's for a task it opened.
 */
export const botLaunch = Effect.fn("botLaunch")(function* (
  bot: Bot,
  input: {
    readonly modelSelection: ModelSelection;
    readonly runtimeMode: RuntimeMode;
    readonly workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy;
    readonly ceiling?: RuntimeMode;
  },
  providers: ReadonlyArray<ServerProvider>,
) {
  const modelSelection = yield* botModelSelection(bot, input.modelSelection, providers);
  const strategy = input.workspaceStrategy;
  const workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy =
    strategy.type === "worktree"
      ? strategy
      : // Like delegate_task: a new worktree from the branch the user is on.
        { type: "worktree", baseRef: strategy.branch ?? "HEAD" };
  const runtimeMode =
    input.ceiling !== undefined && runtimeModeRank(input.ceiling) < runtimeModeRank(bot.permissions)
      ? input.ceiling
      : bot.permissions;
  return { modelSelection, runtimeMode, workspaceStrategy };
});

const SOUL_MAX_BYTES = 12_000;
const MEMORY_INDEX_MAX_BYTES = 6_000;
const TEAM_MAX_BYTES = 4_000;
const PROJECTS_MAX_BYTES = 2_000;
const SECRETS_MAX_BYTES = 8_000;

/** The first lines of `text` that fit in `maxBytes`, then a line saying where the rest is. */
export function capText(text: string, maxBytes: number, rest: string): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let kept = "";
  let bytes = 0;
  for (const line of text.split("\n")) {
    const size = Buffer.byteLength(line, "utf8") + 1;
    if (bytes + size > maxBytes) break;
    kept += `${line}\n`;
    bytes += size;
  }
  return `${kept}[truncated, ${rest}]`;
}

/** Name and role, `SOUL.md`, `MEMORY.md`, how to schedule itself, and the other bots. */
/** A skill draft's writing thread: its id starts so, and its instructions say what to do. */
export const SKILL_DRAFT_THREAD_PREFIX = "skill-draft:";
/** A skill draft's trial: it leaves nothing behind, no memory included. */
export const SKILL_TRIAL_THREAD_PREFIX = "skill-trial:";

/** Model-facing: what a thread writing a skill draft does with the user's sentence. */
const SKILL_DRAFT_INSTRUCTIONS = [
  "<skill_draft>",
  "In this thread the user asks you for a new skill: their first message says what it is for.",
  "Write the skill in the current folder: a SKILL.md with a YAML header holding `name` (lowercase letters, digits and dashes) and `description` (what it does, and when to use it), then the instructions. Add other files beside it only when the skill needs them, such as an example or a template.",
  "If the request leaves something essential open, ask one or two short questions and wait for the answers. Never ask more than two. If it is clear enough, write the skill right away.",
  "Write only in this folder. Answer in the language of the request. When the skill is written, say in one or two sentences what you wrote, and suggest trying it.",
  "</skill_draft>",
].join("\n");

/** A thread opened by "Create with a bot": its id starts so, and its instructions say what to do. */
export const AUTOMATION_DRAFT_THREAD_PREFIX = "automation-draft:";

/** Model-facing: what a thread asked for an automation does with the user's request. */
const AUTOMATION_DRAFT_INSTRUCTIONS = [
  "<automation_draft>",
  "In this thread the user asks you for an automation: their first message says what it should do. Prepare it with the `yunoo_automations` tool. Never do the task itself, and do not use `schedule_task` for it.",
  "Read the formats, then create the automation with its start and its steps. If the request leaves something essential open, ask one or two short questions and wait for the answers. Never ask more than two.",
  "Try it, and correct what the try shows. Nothing you prepare runs until the user applies it in the app: you cannot publish it or turn it on.",
  "Answer in the language of the request. When it is ready, say in one or two sentences what starts it and what it does, and ask the user to look at it.",
  "</automation_draft>",
].join("\n");

/** Model-facing: what git and gh can do for a bot under an account of its own. */
const PROTECTED_GITHUB_INSTRUCTIONS = [
  "<github>",
  "Here, git and gh use the bots' own sign-in to GitHub, whatever the address of the remote. You can push, fetch and open or follow pull requests at github.com, in the repositories that sign-in reaches.",
  "You can't push to any other host, nor push a change to a file in .github/workflows: bots don't have that right. When git or gh refuses for one of these reasons, or says there is no sign-in or that it no longer works, don't look for a way around it. Commit your work, then tell the user what you couldn't push, why, and that it is for them to push it or to sign the bots in.",
  "Never print the sign-in's key, copy it or change it.",
  "</github>",
].join("\n");

export function botInstructions(
  task: BotTask,
  teammates: ReadonlyArray<Pick<Bot, "id" | "name" | "role">>,
  projects: ReadonlyArray<{ readonly id: string; readonly title: string }> = [],
  options: {
    /** Only Claude Code needs the paths: Codex and omp load those folders themselves. */
    readonly sharedSkills?: boolean;
    /** The thread is the bot's main chat, which hands the work out to threads of its own. */
    readonly mainChat?: boolean;
    /** The thread writes a skill draft in its folder, from the user's sentence. */
    readonly skillDraft?: boolean;
    /** The thread prepares an automation, from the user's request. */
    readonly automationDraft?: boolean;
    /** A link below full access started the thread: `remember` refuses it. */
    readonly memoryReadOnly?: boolean;
    /** Own skills the thread's project has a version of, which it uses instead. */
    readonly replacedOwn?: ReadonlyArray<string>;
    /** The bot runs under the bots' account, with their sign-in to GitHub instead of the user's. */
    readonly isProtected?: boolean;
    /** The keys its agent gets here, or that they could not be read. */
    readonly secrets?: ReadonlyArray<BotSecretText> | "unreadable";
  } = {},
): string {
  const { bot, memoryDir, memoryIndexPath } = task;
  const soul = bot.instructions.trim();
  const memoryIndex = task.memoryIndex.trim();
  const sections = [
    `You are ${bot.name}${bot.role === "" ? "" : `, ${bot.role}`}, a bot on the user's team in Yunoo. The user gave you this task.`,
    ...(soul === ""
      ? []
      : [`<soul>\n${capText(soul, SOUL_MAX_BYTES, `read ${task.soulPath}`)}\n</soul>`]),
    [
      "<memory>",
      `Your memory is ${memoryIndexPath}, an index with one dated line per note in ${memoryDir}, newest first. Read the notes that matter for this task.`,
      options.memoryReadOnly === true
        ? "This task came through a link with limited access, so you can read your memory but not add to it: the `remember` tool refuses. If something is worth keeping, say it in your answer. Do not edit these files yourself."
        : "When you learn a preference, a decision or a lesson worth keeping, call the `remember` tool with a topic and the note. It writes the note and its line in the index. Do not edit these files yourself.",
      memoryIndex === ""
        ? "The index is empty."
        : capText(memoryIndex, MEMORY_INDEX_MAX_BYTES, `read ${memoryIndexPath}`),
      "</memory>",
    ].join("\n"),
    ...(options.mainChat !== true
      ? []
      : [
          [
            "<main_chat>",
            "This thread is your main chat with the user. Answer quick questions here yourself. For real work, split the request into separate pieces and start one thread for each with `create_threads`, without asking the user first: give each a short title and a prompt that stands on its own. A piece about a project goes in `create_threads` too, with that project's projectId, not in `yunoo_thread_launch`, whose threads do not report back here; when you cannot tell which project, look at your projects or `yunoo_project_list` before you ask. When one of them finishes, fails or waits for the user, a notice comes back here. Read that thread, then tell the user in a few lines where things stand.",
            "</main_chat>",
          ].join("\n"),
        ]),
    [
      "<automations>",
      "You can wake yourself up later with `schedule_task`. Write the prompt to your future self. Use a `once` schedule for a reminder (\"check CI in 2 hours\"), `fixed_time` or `interval` for routine work, and `webhook` to react to an outside service. By default the run comes back to this thread; for routine work, set `bindToCurrentThread: false` so each run is a task of its own. `list_scheduled_tasks` shows your automations and `delete_scheduled_task` removes one. Schedule only when the user's message or your instructions call for it. What you schedule is active right away, without the user's approval: tell the user so, with what you scheduled and when it next runs. When the user paused one, do not turn it back on or make another in its place: ask the user.",
      "</automations>",
    ].join("\n"),
    [
      "<questions>",
      "Decide yourself what is technical or easy to undo, and say what you decided when you report. Ask the user, with your question tool, only for a serious doubt about the product or the business, spending money, releasing something to the public, or something that cannot be undone. When the task is personal, or its purpose is to get the user's opinion or decision, ask with that tool when you need their answer. Merge a pull request only if your instructions or the user say you may. This never cancels what your instructions tell you to ask, nor a command approval.",
      "When you ask the user to choose (AskUserQuestion, request_user_input), the user reads `question` in large type and `header` as a small label. Put the question itself in `question`: one short sentence that ends with a question mark. Keep `header` to one to three words. Write the context the user needs in your message just before you ask, not in `question`, and do not repeat it in each question.",
      "</questions>",
    ].join("\n"),
    ...(task.skills.length === 0
      ? []
      : [
          [
            "<own_skills>",
            "Your own skills. Read a skill's file before you use it:",
            ...task.skills.map((skill) => `- ${skill.name}: ${skill.path}`),
            "</own_skills>",
          ].join("\n"),
        ]),
    ...((options.replacedOwn ?? []).length === 0
      ? []
      : [
          [
            "<project_skills>",
            `In this project, the project's version of ${(options.replacedOwn ?? []).map((name) => `\`${name}\``).join(", ")} replaces yours. When you use one, tell the user it is the project's version.`,
            "</project_skills>",
          ].join("\n"),
        ]),
    ...(options.sharedSkills !== true || task.sharedSkills.length === 0
      ? []
      : [
          [
            "<shared_skills>",
            "Skills you have switched on that live in the folders of other tools. Read a skill's file before you use it:",
            ...task.sharedSkills.map((skill) => `- ${skill.name}: ${skill.path}`),
            "</shared_skills>",
          ].join("\n"),
        ]),
    ...(projects.length === 0
      ? []
      : [
          [
            "<projects>",
            // The main chat hands work out with `create_threads`, whose threads report back to it.
            options.mainChat === true
              ? "Your projects. Never edit a project's main checkout. When the user's message names one as project:<id>, start that work with `create_threads` and its projectId; the thread gets a worktree of its own."
              : "Your projects. Never edit a project's main checkout. When the user's message names one as project:<id>, do that work in a task of your own: call `yunoo_thread_launch` with its projectId and the work as the message; it starts in a worktree of its own. If it is the project of the folder you are in, work here.",
            capText(
              projects.map((project) => `- ${project.title} (${project.id})`).join("\n"),
              PROJECTS_MAX_BYTES,
              "the other projects are left out",
            ),
            "</projects>",
          ].join("\n"),
        ]),
    ...(teammates.length === 0
      ? []
      : [
          [
            "<team>",
            'The other bots on the user\'s team. Write to one with the `send_to_bot` tool when your instructions or the task call for it: a "question" or "handoff" opens a task of its own for that bot, and its reply comes back to this thread. When you get a question or handoff, answer it with type "reply" and its message id in inReplyTo. When the user\'s message names one as bot:<id>, you may write to that bot.',
            capText(
              teammates
                .map((bot) => `- ${bot.name} (${bot.id})${bot.role === "" ? "" : `: ${bot.role}`}`)
                .join("\n"),
              TEAM_MAX_BYTES,
              "the other bots are left out",
            ),
            "</team>",
          ].join("\n"),
        ]),
    ...secretInstructions(options.secrets ?? []),
    ...(options.isProtected !== true ? [] : [PROTECTED_GITHUB_INSTRUCTIONS]),
    ...(options.skillDraft !== true ? [] : [SKILL_DRAFT_INSTRUCTIONS]),
    ...(options.automationDraft !== true ? [] : [AUTOMATION_DRAFT_INSTRUCTIONS]),
  ];
  return `<bot>\n${sections.join("\n\n")}\n</bot>`;
}

/** What a bot is told of a key. There is no place for its value. */
interface BotSecretText {
  readonly name: string;
  readonly description: string;
}

/** Model-facing: the keys a bot finds in its commands. */
const secretInstructions = (
  secrets: ReadonlyArray<BotSecretText> | "unreadable",
): ReadonlyArray<string> => {
  if (secrets === "unreadable") {
    return [
      "<keys>\nThe keys the user keeps for you could not be read, so none is in your commands. If this task needs one, tell the user.\n</keys>",
    ];
  }
  if (secrets.length === 0) return [];
  return [
    [
      "<keys>",
      "The user gave you these keys. Each one is an environment variable of the commands you run: use it by its name, such as `$NAME`. Never print a key's value, and never write it in a file, a commit, a message or an answer. When a key is refused or you miss one, tell the user which, and don't look for another way in.",
      capText(
        secrets
          .map(({ name, description }) => {
            const use = description.replaceAll(/\s+/g, " ").trim();
            return `- ${name}${use === "" ? "" : `: ${use}`}`;
          })
          .join("\n"),
        SECRETS_MAX_BYTES,
        "the other keys are left out",
      ),
      "</keys>",
    ].join("\n"),
  ];
};

/** Every known skill that is neither checked in `bot.json` nor in the bot's `skills/` folder. */
export function botDisabledSkills(task: BotTask, knownSkills: Iterable<string>): Array<string> {
  const allowed = new Set(
    [...task.bot.skills, ...task.skills.map((skill) => skill.name)].map((name) =>
      name.toLowerCase(),
    ),
  );
  return [...new Set(knownSkills)].filter((name) => !allowed.has(name.toLowerCase()));
}
