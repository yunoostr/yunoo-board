import { BotId, type SkillLibraryEntry, type SkillVersion } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { givenSkillFiles, planBotSkills } from "./skillPlan.ts";

const hugo = BotId.make("hugo");
const project = "/work/shop";
const version = (path: string, origin: string, botId?: BotId): SkillVersion => ({
  path,
  source: origin === "project" ? "project" : origin === "bot" ? "bot" : "claude",
  origin,
  ...(botId === undefined ? {} : { botId }),
});
const entry = (name: string, versions: ReadonlyArray<SkillVersion>): SkillLibraryEntry => ({
  name,
  description: "",
  category: "code",
  versions,
  botIds: [hugo],
});
// Three versions of one name: Claude Code's, Codex's, and the project's.
const review = entry("review", [
  version("/home/me/.claude/skills/review/SKILL.md", "claude"),
  version("/home/me/.codex/skills/review/SKILL.md", "codex"),
  version("/work/shop/.agents/skills/review/SKILL.md", "project"),
]);
const plan = (agent: "claude" | "codex", projectRoot: string | null, library = [review]) =>
  planBotSkills({ agent, botId: hugo, botSkills: ["review", "solo"], projectRoot, library });

describe("planBotSkills", () => {
  it("gives a Claude bot Claude Code's version outside the project, the project's inside", () => {
    expect(plan("claude", null)).toEqual({ prompt: [], ownBeaten: [], offNames: [], offPaths: [] });
    expect(plan("claude", project)).toEqual({
      prompt: [{ name: "review", path: "/work/shop/.agents/skills/review/SKILL.md" }],
      ownBeaten: [],
      offNames: ["review"],
      offPaths: [],
    });
  });

  it("gives a Codex bot Codex's version outside the project, the project's inside", () => {
    expect(plan("codex", null)).toEqual({
      prompt: [],
      ownBeaten: [],
      offNames: [],
      offPaths: [],
    });
    expect(plan("codex", project)).toEqual({
      prompt: [],
      ownBeaten: [],
      offNames: [],
      offPaths: ["/home/me/.codex/skills/review/SKILL.md"],
    });
  });

  it("gives every skill of the home by its path to an account that can't read that home", () => {
    const solo = entry("solo", [version("/home/me/.claude/skills/solo/SKILL.md", "claude")]);
    const codexs = entry("solo", [version("/home/me/.codex/skills/solo/SKILL.md", "codex")]);
    const own = entry("mine", [version("/bots/hugo/skills/mine/SKILL.md", "bot", hugo)]);
    const closed = (agent: "claude" | "codex", projectRoot: string | null, library = [review]) =>
      planBotSkills({
        agent,
        botId: hugo,
        botSkills: ["review", "solo"],
        projectRoot,
        library,
        homeClosed: true,
      });
    expect(closed("claude", null, [review, solo, own])).toEqual({
      prompt: [
        { name: "review", path: "/home/me/.claude/skills/review/SKILL.md" },
        { name: "solo", path: "/home/me/.claude/skills/solo/SKILL.md" },
      ],
      ownBeaten: [],
      offNames: [],
      offPaths: [],
    });
    expect(closed("codex", null, [review, codexs]).prompt).toEqual([
      { name: "review", path: "/home/me/.codex/skills/review/SKILL.md" },
      { name: "solo", path: "/home/me/.codex/skills/solo/SKILL.md" },
    ]);
    // The project's own, in the thread's folder, still loads by itself.
    expect(closed("codex", project)).toEqual({
      prompt: [],
      ownBeaten: [],
      offNames: [],
      offPaths: [],
    });
  });

  it("changes version with the bot's agent", () => {
    const shared = entry("review", [
      version("/home/me/.claude/skills/review/SKILL.md", "claude"),
      version("/home/me/.codex/skills/review/SKILL.md", "codex"),
      version("/home/me/.agents/skills/review/SKILL.md", "agents"),
    ]);
    // Claude Code loads its own; Codex keeps its own and drops the shared copy it would load too.
    expect(plan("claude", null, [shared]).prompt).toEqual([]);
    expect(plan("codex", null, [shared]).offPaths).toEqual([
      "/home/me/.agents/skills/review/SKILL.md",
    ]);
  });

  it("puts the bot's own version before its agent's, and the project's before both", () => {
    const own = entry("review", [
      version("/bots/hugo/skills/review/SKILL.md", "bot", hugo),
      version("/home/me/.claude/skills/review/SKILL.md", "claude"),
      version("/work/shop/.claude/skills/review/SKILL.md", "project"),
    ]);
    expect(plan("claude", null, [own])).toEqual({
      prompt: [],
      ownBeaten: [],
      offNames: ["review"],
      offPaths: [],
    });
    expect(plan("claude", project, [own])).toEqual({
      prompt: [{ name: "review", path: "/work/shop/.claude/skills/review/SKILL.md" }],
      ownBeaten: ["review"],
      offNames: ["review"],
      offPaths: [],
    });
  });

  it("leaves a skill with one version as before", () => {
    const solo = (path: string, origin: string) => [entry("solo", [version(path, origin)])];
    // Claude Code: its own folder loads alone, a shared folder goes in the prompt.
    expect(plan("claude", null, solo("/home/me/.claude/skills/solo/SKILL.md", "claude"))).toEqual({
      prompt: [],
      ownBeaten: [],
      offNames: [],
      offPaths: [],
    });
    expect(
      plan("claude", null, solo("/home/me/.agents/skills/solo/SKILL.md", "agents")).prompt,
    ).toEqual([{ name: "solo", path: "/home/me/.agents/skills/solo/SKILL.md" }]);
    // Codex: left to find its own.
    expect(plan("codex", null, solo("/home/me/.agents/skills/solo/SKILL.md", "agents"))).toEqual({
      prompt: [],
      ownBeaten: [],
      offNames: [],
      offPaths: [],
    });
  });

  it("gives Codex by its path a version it cannot load, when versions differ", () => {
    const library: ReadonlyArray<SkillLibraryEntry> = [
      {
        name: "plan",
        description: "",
        category: "other",
        versions: [
          version("/home/me/.claude/skills/plan/SKILL.md", "claude"),
          version("/home/me/.omp/agent/skills/plan/SKILL.md", "omp"),
        ],
        botIds: [hugo],
      },
    ];
    const codex = planBotSkills({
      agent: "codex",
      botId: hugo,
      botSkills: ["plan"],
      projectRoot: null,
      library,
    });
    expect(codex.prompt).toEqual([{ name: "plan", path: "/home/me/.claude/skills/plan/SKILL.md" }]);
  });

  it("lists every path of the version it gives, and none of the others'", () => {
    const linked = (path: string, origin: string, realPath: string) => ({
      ...version(path, origin),
      realPath,
    });
    const library = [
      entry("review", [
        version("/bots/hugo/skills/review/SKILL.md", "bot", hugo),
        version("/bots/ada/skills/review/SKILL.md", "bot", BotId.make("ada")),
        linked("/home/me/.claude/skills/review/SKILL.md", "claude", "/store/review/SKILL.md"),
        linked("/work/shop/.claude/skills/review/SKILL.md", "project", "/store/review/SKILL.md"),
      ]),
      entry("solo", [version("/home/me/.agents/skills/solo/SKILL.md", "agents")]),
      entry("gone", []),
      entry("not-on", [version("/home/me/.claude/skills/not-on/SKILL.md", "claude")]),
    ];
    const given = (projectRoot: string | null) =>
      Object.fromEntries(
        givenSkillFiles({
          agent: "claude",
          botId: hugo,
          botSkills: ["review", "solo", "gone"],
          projectRoot,
          library,
        }),
      );
    const solo = ["/home/me/.agents/skills/solo/SKILL.md"];
    expect(given(null)).toEqual({ review: ["/bots/hugo/skills/review/SKILL.md"], solo });
    expect(given(project)).toEqual({
      review: [
        "/home/me/.claude/skills/review/SKILL.md",
        "/work/shop/.claude/skills/review/SKILL.md",
        "/store/review/SKILL.md",
      ],
      solo,
    });
  });

  it("gives a trial the draft over every version of its name", () => {
    const library: ReadonlyArray<SkillLibraryEntry> = [
      {
        name: "plan",
        description: "",
        category: "other",
        versions: [
          version("/home/me/.claude/skills/plan/SKILL.md", "claude"),
          version("/home/me/.codex/skills/plan/SKILL.md", "codex"),
        ],
        botIds: [hugo],
      },
    ];
    const draft = { name: "plan", path: "/bots/hugo/skill-drafts/x/SKILL.md" };
    const plan = (agent: "claude" | "codex") =>
      planBotSkills({
        agent,
        botId: hugo,
        botSkills: ["plan"],
        projectRoot: project,
        library,
        draft,
      });
    expect(plan("claude").prompt).toEqual([draft]);
    expect(plan("claude").offNames).toEqual(["plan"]);
    expect(plan("codex").prompt).toEqual([draft]);
    expect(plan("codex").offPaths).toEqual(["/home/me/.codex/skills/plan/SKILL.md"]);
  });
});
