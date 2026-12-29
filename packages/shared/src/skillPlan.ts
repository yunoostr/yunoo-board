import type { BotId, SkillLibraryEntry, SkillVersion } from "@yunoo/contracts";

/** The agents a bot runs on. */
export type BotAgent = "claude" | "codex";

/** What a bot's thread does about its skills, beyond what its agent finds on its own. */
export interface SkillPlan {
  /**
   * Skills, besides the bot's own, whose `SKILL.md` path goes in the bot's instructions, as the
   * agent does not load them.
   */
  readonly prompt: ReadonlyArray<{ readonly name: string; readonly path: string }>;
  /** The bot's own skills another version beats, left out of its own list. */
  readonly ownBeaten: ReadonlyArray<string>;
  /** Names the agent must not load itself, as another version of the name wins (Claude Code). */
  readonly offNames: ReadonlyArray<string>;
  /** `SKILL.md` paths the agent must not load, as another version wins (Codex). */
  readonly offPaths: ReadonlyArray<string>;
}

const SEP = /[\\/]/;
/** Whether `file` lies under `root`, separators of either system taken alike. */
const under = (root: string, file: string) => {
  const parts = root.split(SEP).filter((part) => part !== "");
  const inside = file.split(SEP).filter((part) => part !== "");
  return parts.length < inside.length && parts.every((part, index) => inside[index] === part);
};
/** The file a version is, through links. */
const realOf = (version: SkillVersion) => version.realPath ?? version.path;
/** The tool folder a project version sits in: `.claude`, `.agents`, `.codex` or `.omp`. */
const projectFolder = (root: string, file: string) =>
  file.split(SEP).filter((part) => part !== "")[
    root.split(SEP).filter((part) => part !== "").length
  ];

/**
 * The version of a name a bot's thread gets: the one of the thread's project, then the one written
 * for the bot, then the one of its agent, then the shared one, then another agent's, then the one
 * of another of the bot's projects. Within a project, the agent's own folder comes first.
 */
export function pickSkillVersion(
  versions: ReadonlyArray<SkillVersion>,
  input: {
    readonly agent: BotAgent;
    /** `null` for the versions any bot of the agent gets, outside its own. */
    readonly botId: BotId | null;
    readonly projectRoot: string | null;
  },
): SkillVersion | undefined {
  const usable = versions.filter((version) => version.broken === undefined);
  const agentFolders = input.agent === "claude" ? [".claude"] : [".agents", ".codex"];
  const inProject = usable.filter(
    (version) =>
      version.origin === "project" &&
      input.projectRoot !== null &&
      under(input.projectRoot, version.path),
  );
  const root = input.projectRoot ?? "";
  return (
    inProject.find((version) => agentFolders.includes(projectFolder(root, version.path) ?? "")) ??
    inProject[0] ??
    usable.find((version) => version.botId === input.botId) ??
    usable.find((version) =>
      input.agent === "claude"
        ? version.origin === "claude" || version.origin === "plugin"
        : version.origin === "codex",
    ) ??
    usable.find((version) => version.origin === "agents") ??
    usable.find((version) => version.origin !== "project" && version.botId === undefined) ??
    usable.find((version) => version.origin === "project" && version.botId === undefined)
  );
}

/** The versions an agent loads on its own in a thread of `projectRoot`. */
function nativeVersions(
  versions: ReadonlyArray<SkillVersion>,
  agent: BotAgent,
  projectRoot: string | null,
  homeClosed = false,
) {
  if (homeClosed) versions = versions.filter((version) => version.origin === "project");
  const inProject = (version: SkillVersion, folders: ReadonlyArray<string>) =>
    version.origin === "project" &&
    projectRoot !== null &&
    under(projectRoot, version.path) &&
    folders.includes(projectFolder(projectRoot, version.path) ?? "");
  return agent === "claude"
    ? // Claude Code reads ~/.claude before the project's .claude, and keeps the first of a name.
      [
        ...versions.filter((version) => version.origin === "claude"),
        ...versions.filter((version) => inProject(version, [".claude"])),
      ]
    : // Codex reads them all and keeps every version of a name.
      versions.filter(
        (version) =>
          version.origin === "codex" ||
          version.origin === "agents" ||
          inProject(version, [".agents", ".codex"]),
      );
}

/** The versions of a name a bot may get, and the one it gets; nothing for a skill it has not. */
function versionsForBot(
  entry: SkillLibraryEntry,
  input: {
    readonly agent: BotAgent;
    readonly botId: BotId;
    readonly botSkills: ReadonlyArray<string>;
    readonly projectRoot: string | null;
  },
) {
  const own = entry.versions.some((version) => version.botId === input.botId);
  if (!own && !input.botSkills.includes(entry.name)) return undefined;
  // Another bot's own version never reaches this one.
  const versions = entry.versions.filter(
    (version) => version.botId === undefined || version.botId === input.botId,
  );
  // One file found at several paths is one version: the path placed highest for this thread
  // stands for it.
  const files = new Map<string, Array<SkillVersion>>();
  for (const version of versions) {
    files.set(realOf(version), [...(files.get(realOf(version)) ?? []), version]);
  }
  const candidates = [...files.values()].map(
    (found) => pickSkillVersion(found, input) ?? found[0]!,
  );
  const winner = candidates.length === 1 ? candidates[0] : pickSkillVersion(candidates, input);
  return winner === undefined
    ? undefined
    : { own, versions, winner, alone: candidates.length === 1 };
}

/** For each skill a bot has, every path its version for this thread is found at. */
export const givenSkillFiles = (
  input: Parameters<typeof versionsForBot>[1] & {
    readonly library: ReadonlyArray<SkillLibraryEntry>;
  },
): ReadonlyMap<string, ReadonlyArray<string>> =>
  new Map(
    input.library.flatMap((entry) => {
      const found = versionsForBot(entry, input);
      if (found === undefined) return [];
      const file = realOf(found.winner);
      const paths = found.versions
        .filter((version) => realOf(version) === file)
        .map((version) => version.path);
      return [[entry.name, [...new Set([...paths, file])]] as const];
    }),
  );

/**
 * For each skill a bot has, the version it gets and what that takes: nothing when its agent would
 * load that version anyway, or a name or paths turned off and the winner's path in the prompt.
 * A skill with one version works as it did before: a bot's own skill and a shared one Claude Code
 * cannot find go in the prompt; Codex is left to find its own.
 */
export function planBotSkills(input: {
  readonly agent: BotAgent;
  readonly botId: BotId;
  readonly botSkills: ReadonlyArray<string>;
  readonly projectRoot: string | null;
  readonly library: ReadonlyArray<SkillLibraryEntry>;
  /** The agent runs under an account that can't read this home: it finds no skill there itself. */
  readonly homeClosed?: boolean;
  /** A draft being tried: it wins its name over every other version, which goes off. */
  readonly draft?: { readonly name: string; readonly path: string };
}): SkillPlan {
  const prompt: Array<{ name: string; path: string }> = [];
  const ownBeaten: Array<string> = [];
  const offNames: Array<string> = [];
  const offPaths: Array<string> = [];
  const draft = input.draft;
  if (draft !== undefined) {
    const versions = input.library.find((entry) => entry.name === draft.name)?.versions ?? [];
    const native = nativeVersions(versions, input.agent, input.projectRoot, input.homeClosed);
    if (input.agent === "claude" && native.length > 0) offNames.push(draft.name);
    if (input.agent === "codex") offPaths.push(...native.map((version) => version.path));
    if (versions.some((version) => version.botId === input.botId)) ownBeaten.push(draft.name);
    prompt.push({ name: draft.name, path: draft.path });
  }
  for (const entry of input.library) {
    if (entry.name === draft?.name) continue;
    const found = versionsForBot(entry, input);
    if (found === undefined) continue;
    const { own, versions, winner } = found;
    if (found.alone && input.homeClosed === true) {
      const native = nativeVersions(versions, input.agent, input.projectRoot, true);
      if (winner.botId === undefined && !native.includes(winner)) {
        prompt.push({ name: entry.name, path: winner.path });
      }
      continue;
    }
    if (found.alone) {
      // One version: as before the rule. Claude Code is told about a shared skill it cannot find
      // on its own; Codex finds its own.
      const folder = winner.path.split(SEP).at(-4);
      if (
        input.agent === "claude" &&
        winner.botId === undefined &&
        (["agents", "codex", "omp"].includes(winner.origin) ||
          (winner.origin === "project" && folder !== ".claude"))
      ) {
        prompt.push({ name: entry.name, path: winner.path });
      }
      continue;
    }
    // The winner's file, wherever the agent finds it, is never turned off.
    const isWinner = (version: SkillVersion) => realOf(version) === realOf(winner);
    const native = nativeVersions(versions, input.agent, input.projectRoot, input.homeClosed);
    const ownWins = winner.botId === input.botId;
    if (own && !ownWins) ownBeaten.push(entry.name);
    if (input.agent === "claude") {
      // The bot's own skill is listed apart; the agent's own copy of the name goes off.
      if (ownWins) {
        if (native.length > 0) offNames.push(entry.name);
        continue;
      }
      if (native[0] !== undefined && isWinner(native[0])) continue;
      if (native.length > 0) offNames.push(entry.name);
      prompt.push({ name: entry.name, path: winner.path });
    } else {
      const others = native.filter((version) => !isWinner(version));
      offPaths.push(...others.map((version) => version.path));
      const loaded = native.some(isWinner);
      // A version Codex cannot load reaches it by its path.
      if (!ownWins && !loaded) {
        prompt.push({ name: entry.name, path: winner.path });
      }
    }
  }
  // Sorted, so a different order on disk does not read as a change and reload the thread.
  return {
    prompt,
    ownBeaten,
    offNames: [...new Set(offNames)].sort(),
    offPaths: [...new Set(offPaths)].sort(),
  };
}
