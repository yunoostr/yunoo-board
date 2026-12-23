import {
  type BotId,
  BotSkillName,
  type BotFileInvalidError,
  type BotNotFoundError,
  type BotSkillRejectedError,
  type BotStorageError,
  CommandId,
  type SkillDraft,
  SkillDraftThreadError,
  type SkillDraftRef,
  type SkillDraftStartInput,
  type SkillDraftTryInput,
  type SkillMergeStartInput,
  type SkillVersion,
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { botThreadModel } from "./BotMainThread.ts";
import { SKILL_DRAFT_THREAD_PREFIX, SKILL_TRIAL_THREAD_PREFIX } from "./botTask.ts";
import * as Bots from "./Bots.ts";

const isSkillName = Schema.is(BotSkillName);

type DraftError =
  | SkillDraftThreadError
  | BotNotFoundError
  | BotFileInvalidError
  | BotSkillRejectedError
  | BotStorageError;

/** A skill written with a bot: its writing thread and its trials. The files live in `Bots`. */
export class SkillDrafts extends Context.Service<
  SkillDrafts,
  {
    /**
     * A draft folder in the bot's, and a thread of the bot working in it, with the request as its
     * first message. The thread runs beside the bot's other work and interrupts none.
     */
    readonly start: (input: SkillDraftStartInput) => Effect.Effect<SkillDraft, DraftError>;
    /**
     * A trial of the draft: a thread of the bot in the project, supervised, so no file of the
     * project changes without the user's approval. While one runs, it stays and is returned.
     */
    readonly try: (input: SkillDraftTryInput) => Effect.Effect<SkillDraft, DraftError>;
    /**
     * A draft that brings every version of a skill together: it starts as a copy of the first
     * version, and the bot's thread gets all of them in its first message. Nothing outside the
     * draft is written; keeping it goes through a sync.
     */
    readonly merge: (
      input: SkillMergeStartInput & { readonly projectRoots: ReadonlyArray<string> },
    ) => Effect.Effect<SkillDraft, DraftError>;
    /** Stops the trial's thread and archives it. */
    readonly endTrial: (ref: SkillDraftRef) => Effect.Effect<SkillDraft, DraftError>;
    /** Stops and archives the draft's threads, then removes its folder. */
    readonly discard: (ref: SkillDraftRef) => Effect.Effect<void, DraftError>;
    /** Every draft of a bot, discarded before the bot goes: no thread of it is left running. */
    readonly discardAll: (botId: BotId) => Effect.Effect<void, DraftError>;
  }
>()("yunoo/bots/SkillDrafts") {}

/** Model-facing: the first message of a trial. */
const draftTrialMessage = (name: string, file: string) =>
  [
    `Try the skill \`${name}\` on real work in this project, as the user would use it: read ${file} and follow it.`,
    "This is a trial. Do not change any file of the project, do not commit, push or send anything, and do not save anything to your memory. Where the skill writes a file, show what you would write instead.",
    "End with the result, as the user would see it.",
  ].join("\n");

/** What a version is called in the bot's message: where it lives. */
const versionLabel = (version: SkillVersion) => {
  const parts = version.path.split(/[\\/]/);
  if (version.origin === "project") return `the project ${parts.at(-5) ?? version.path}`;
  return (
    {
      claude: "Claude Code",
      codex: "Codex",
      agents: "the shared folder",
      omp: "Oh My Pi",
      plugin: "a plugin",
      bot: "a bot's own folder",
    }[version.origin] ?? version.origin
  );
};
/** A version's SKILL.md in the message, cut where it gets long. */
const VERSION_TEXT_MAX = 16_000;

/** Model-facing: the first message of a thread that brings versions together. */
const mergeMessage = (
  name: string,
  request: string,
  versions: ReadonlyArray<{
    readonly label: string;
    readonly text: string;
    readonly files: ReadonlyArray<string>;
  }>,
) =>
  [
    `Bring the ${versions.length} versions of the skill \`${name}\` below together into one SKILL.md, in your working folder. It starts as a copy of the first version; keep its header and its name, ${name}.`,
    ...(request.trim() === "" ? [] : [`What the user expects: ${request.trim()}`]),
    'A rule that only a project\'s version has stays limited to that project: write it as "In <project>, ...".',
    "Write nothing outside your working folder. When you are done, say in two sentences what you kept and from which version.",
    ...versions.map((version) =>
      [
        `<version from="${version.label}"${version.files.length <= 1 ? "" : ` files="${version.files.join(", ")}"`}>`,
        version.text.length > VERSION_TEXT_MAX
          ? `${version.text.slice(0, VERSION_TEXT_MAX)}\n[cut here]`
          : version.text,
        "</version>",
      ].join("\n"),
    ),
  ].join("\n\n");

const make = Effect.gen(function* () {
  const bots = yield* Bots.Bots;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;

  const failed = (reason: string) => () => new SkillDraftThreadError({ reason });
  const uuid = random.uuidV4().pipe(Effect.mapError(failed("no id")));
  /** The bot's model, on Claude Code or Codex: the agents whose skills Yunoo arranges. */
  const modelOf = Effect.fn("SkillDrafts.modelOf")(function* (
    bot: Parameters<typeof botThreadModel>[0],
    projectId: Parameters<typeof botThreadModel>[1],
  ) {
    const { modelSelection, driver } = yield* botThreadModel(bot, projectId).pipe(
      Effect.provideService(ProviderRegistry.ProviderRegistry, providers),
      Effect.provideService(ServerSettings.ServerSettingsService, settings),
      Effect.mapError((cause) => new SkillDraftThreadError({ reason: cause.reason })),
    );
    if (driver !== "claudeAgent" && driver !== "codex") {
      return yield* new SkillDraftThreadError({
        reason: `${bot.name} does not run on Claude or Codex.`,
      });
    }
    return modelSelection;
  });
  /**
   * Stops a thread and archives it; one already gone or archived is let be. One that will not stop
   * fails, so its draft is not removed under it in silence.
   */
  const close = Effect.fn("SkillDrafts.close")(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
    if (shell === null || shell.archivedAt !== null) return;
    for (const type of ["thread.stop", "thread.archive"] as const) {
      const id = yield* uuid;
      yield* threads
        .dispatch({ type, commandId: CommandId.make(`skill-draft-${type}:${id}`), threadId })
        .pipe(
          Effect.mapError(
            () =>
              new SkillDraftThreadError({
                reason: `the thread "${shell.title}" would not stop. The draft is kept.`,
              }),
          ),
        );
    }
  });

  const start: SkillDrafts["Service"]["start"] = Effect.fn("SkillDrafts.start")(function* ({
    botId,
    request,
  }) {
    const bot = yield* bots.get(botId);
    const { projectId } = yield* folders.ensureScratchProject.pipe(
      Effect.mapError((cause) => new SkillDraftThreadError({ reason: cause.message })),
    );
    const modelSelection = yield* modelOf(bot, projectId);
    const id = yield* uuid;
    const threadId = ThreadId.make(`${SKILL_DRAFT_THREAD_PREFIX}${bot.id}:${id}`);
    const { draft, folder } = yield* bots.createSkillDraft({ botId, id, request, threadId });
    yield* launches
      .launch({
        commandId: CommandId.make(`skill-draft-create:${threadId}`),
        threadId,
        projectId,
        title: `Skill: ${request.slice(0, 60)}`,
        titleRenamed: true,
        modelSelection,
        // Its edits stay in the draft folder, its own working folder.
        runtimeMode: "auto-accept-edits",
        interactionMode: "default",
        workspaceStrategy: { type: "existing_worktree", worktreePath: folder },
        botId,
        createdBy: "user",
        creationSource: "server",
        // The sentence alone: what a writing thread does with it is in the bot's instructions.
        initialMessage: { text: request, attachments: [] },
      })
      .pipe(
        Effect.tapError(() => bots.removeSkillDraft({ botId, id })),
        Effect.mapError((cause) => new SkillDraftThreadError({ reason: cause.message })),
      );
    return draft;
  });

  const merge: SkillDrafts["Service"]["merge"] = Effect.fn("SkillDrafts.merge")(function* ({
    botId,
    name,
    request,
    projectRoots,
  }) {
    const entry = (yield* bots.skillLibrary({ projectRoots })).find((skill) => skill.name === name);
    const versions = (entry?.versions ?? []).filter((version) => version.broken === undefined);
    const first = versions[0];
    if (first === undefined || versions.length < 2) {
      return yield* new SkillDraftThreadError({
        reason: `${name} has no versions to bring together.`,
      });
    }
    const read = yield* Effect.forEach(versions, (version) =>
      Effect.map(bots.readSkill({ path: version.path, projectRoots }), (content) => ({
        label: versionLabel(version),
        text: content.text,
        files: content.files,
      })),
    );
    const bot = yield* bots.get(botId);
    const { projectId } = yield* folders.ensureScratchProject.pipe(
      Effect.mapError((cause) => new SkillDraftThreadError({ reason: cause.message })),
    );
    const modelSelection = yield* modelOf(bot, projectId);
    const id = yield* uuid;
    const threadId = ThreadId.make(`${SKILL_DRAFT_THREAD_PREFIX}${bot.id}:${id}`);
    const { draft, folder } = yield* bots.createSkillDraft({
      botId,
      id,
      request,
      threadId,
      merge: { name },
    });
    // The first version is the start: the same safe write as any edit of a draft.
    const seed = yield* bots.readSkillFiles({ path: first.path, projectRoots });
    yield* bots
      .writeSkillDraft({
        botId,
        id,
        name: seed.name,
        description: seed.description,
        files: seed.files,
        token: null,
        removed: [],
      })
      .pipe(Effect.tapError(() => bots.removeSkillDraft({ botId, id })));
    yield* launches
      .launch({
        commandId: CommandId.make(`skill-draft-create:${threadId}`),
        threadId,
        projectId,
        title: `Skill: ${name}`,
        titleRenamed: true,
        modelSelection,
        runtimeMode: "auto-accept-edits",
        interactionMode: "default",
        workspaceStrategy: { type: "existing_worktree", worktreePath: folder },
        botId,
        createdBy: "user",
        creationSource: "server",
        initialMessage: { text: mergeMessage(name, request, read), attachments: [] },
      })
      .pipe(
        Effect.tapError(() => bots.removeSkillDraft({ botId, id })),
        Effect.mapError((cause) => new SkillDraftThreadError({ reason: cause.message })),
      );
    return draft;
  });

  const endTrial: SkillDrafts["Service"]["endTrial"] = Effect.fn("SkillDrafts.endTrial")(
    function* (ref) {
      const draft = yield* bots.skillDraft(ref);
      if (draft.trial !== undefined) yield* close(draft.trial.threadId);
      return yield* bots.setSkillDraftTrial(ref, null);
    },
  );

  const tryDraftUnlocked = Effect.fn("SkillDrafts.try")(function* ({
    botId,
    id,
    projectId,
  }: SkillDraftTryInput) {
    const current = yield* bots.skillDraft({ botId, id });
    // The name goes in the trial's instructions: only a skill name does. Checked before the
    // trial running is closed, so a refused one leaves it be.
    if (!isSkillName(current.name)) {
      return yield* new SkillDraftThreadError({
        reason: "the skill needs a name in lowercase letters, digits and dashes first.",
      });
    }
    // A second "Try it" while a trial runs, as a double click sends: the one running stays.
    if (current.trial !== undefined) {
      const shell = yield* threads
        .getThreadShell(current.trial.threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (shell !== null && shell.archivedAt === null) return current;
    }
    const draft = yield* endTrial({ botId, id });
    const bot = yield* bots.get(botId);
    const modelSelection = yield* modelOf(bot, projectId);
    const threadId = ThreadId.make(`${SKILL_TRIAL_THREAD_PREFIX}${bot.id}:${yield* uuid}`);
    // Named first, so the trial's thread gets the draft over any other version of its name.
    const named = yield* bots.setSkillDraftTrial({ botId, id }, { threadId, projectId });
    yield* launches
      .launch({
        commandId: CommandId.make(`skill-trial-create:${threadId}`),
        threadId,
        projectId,
        title: `Trial: ${draft.name}`,
        titleRenamed: true,
        modelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        botId,
        createdBy: "user",
        creationSource: "server",
        initialMessage: {
          text: draftTrialMessage(draft.name, yield* bots.skillDraftFile({ botId, id })),
          attachments: [],
        },
      })
      .pipe(
        Effect.tapError(() => bots.setSkillDraftTrial({ botId, id }, null)),
        Effect.mapError((cause) => new SkillDraftThreadError({ reason: cause.message })),
      );
    return named;
  });

  // ponytail: one lock for every draft's trials; per draft if trials ever pile up.
  const trials = yield* Semaphore.make(1);
  const tryDraft: SkillDrafts["Service"]["try"] = (input) =>
    trials.withPermits(1)(tryDraftUnlocked(input));
  const endTrialLocked: SkillDrafts["Service"]["endTrial"] = (ref) =>
    trials.withPermits(1)(endTrial(ref));

  const discard: SkillDrafts["Service"]["discard"] = Effect.fn("SkillDrafts.discard")(
    function* (ref) {
      const draft = yield* bots.skillDraft(ref);
      if (draft.trial !== undefined) yield* close(draft.trial.threadId);
      yield* close(draft.threadId);
      yield* bots.removeSkillDraft(ref);
    },
  );

  const discardAll: SkillDrafts["Service"]["discardAll"] = Effect.fn("SkillDrafts.discardAll")(
    function* (botId) {
      for (const draft of (yield* bots.skillDrafts).filter((entry) => entry.botId === botId)) {
        yield* discard({ botId, id: draft.id });
      }
    },
  );

  return SkillDrafts.of({
    start,
    merge,
    try: tryDraft,
    endTrial: endTrialLocked,
    discard,
    discardAll,
  });
});

export const layer = Layer.effect(SkillDrafts, make);
