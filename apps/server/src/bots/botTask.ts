import type {
  Bot,
  ModelSelection,
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
  RuntimeMode,
} from "@yunoo/contracts";

import type { BotTask } from "./Bots.ts";

/** A bot's task runs with the bot's model, effort and permissions, in a worktree of its own. */
export function botLaunch(
  bot: Bot,
  input: {
    readonly modelSelection: ModelSelection;
    readonly runtimeMode: RuntimeMode;
    readonly workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy;
  },
) {
  const base: ModelSelection = bot.model ?? input.modelSelection;
  const modelSelection: ModelSelection =
    bot.effort === null
      ? base
      : {
          ...base,
          options: [
            ...(base.options ?? []).filter((option) => option.id !== "effort"),
            { id: "effort", value: bot.effort },
          ],
        };
  const strategy = input.workspaceStrategy;
  const workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy =
    strategy.type === "worktree"
      ? strategy
      : // Like delegate_task: a new worktree from the branch the user is on.
        { type: "worktree", baseRef: strategy.branch ?? "HEAD" };
  return {
    modelSelection,
    runtimeMode: bot.permissions,
    workspaceStrategy,
  };
}

/** Name and role, then `SOUL.md`, then `MEMORY.md` with where the notes live. */
export function botInstructions(task: BotTask): string {
  const { bot, memoryDir, memoryIndexPath: memoryIndex } = task;
  const sections = [
    `You are ${bot.name}${bot.role === "" ? "" : `, ${bot.role}`}, a bot on the user's team in yunoo. The user gave you this task.`,
    ...(bot.instructions.trim() === "" ? [] : [`<soul>\n${bot.instructions.trim()}\n</soul>`]),
    [
      "<memory>",
      `Your memory is ${memoryIndex}, an index with one dated line per note in ${memoryDir}. Read the notes that matter for this task.`,
      `When you learn something worth keeping, write it to ${memoryDir}/YYYY-MM-DD-topic.md and add its dated line, linking to it, to ${memoryIndex}.`,
      ...(task.memoryIndex.trim() === "" ? ["The index is empty."] : [task.memoryIndex.trim()]),
      "</memory>",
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
  ];
  return `<bot>\n${sections.join("\n\n")}\n</bot>`;
}

/** Every known skill that is neither checked in `bot.json` nor in the bot's `skills/` folder. */
export function botDisabledSkills(task: BotTask, knownSkills: Iterable<string>): Array<string> {
  const allowed = new Set(
    [...task.bot.skills, ...task.skills.map((skill) => skill.name)].map((name) =>
      name.toLowerCase(),
    ),
  );
  return [...new Set(knownSkills)].filter((name) => !allowed.has(name.toLowerCase()));
}
