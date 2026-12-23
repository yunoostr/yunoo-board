import {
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
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { botThreadModel } from "./BotMainThread.ts";
import * as Bots from "./Bots.ts";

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
     * project changes without the user's approval. A trial already running stops first.
     */
    readonly try: (input: SkillDraftTryInput) => Effect.Effect<SkillDraft, DraftError>;
    /** Stops the trial's thread and archives it. */
    readonly endTrial: (ref: SkillDraftRef) => Effect.Effect<SkillDraft, DraftError>;
    /** Stops and archives the draft's threads, then removes its folder. */
    readonly discard: (ref: SkillDraftRef) => Effect.Effect<void, DraftError>;
  }
>()("yunoo/bots/SkillDrafts") {}

/** Model-facing: the first message of a draft's writing thread. */
export const draftRequestMessage = (request: string) =>
  [
    // The sentence first: the chat shows the start of this message.
    request,
    "",
    "The user wants a new skill; the sentence above is their request.",
    "Write the skill in the current folder: a SKILL.md with a YAML header holding `name` (lowercase letters, digits and dashes) and `description` (what it does, and when to use it), then the instructions. Add other files beside it only when the skill needs them, such as an example or a template.",
    "If the request leaves something essential open, ask one or two short questions and wait for the answers. Never ask more than two. If it is clear enough, write the skill right away.",
    "Write only in this folder. Answer in the language of the request. When the skill is written, say in one or two sentences what you wrote, and suggest trying it.",
  ].join("\n");

/** Model-facing: the first message of a trial. */
export const draftTrialMessage = (name: string, file: string) =>
  [
    `Try the skill \`${name}\` on real work in this project, as the user would use it: read ${file} and follow it.`,
    "This is a trial. Do not change any file of the project, and do not commit, push or send anything. Where the skill writes a file, show what you would write instead.",
    "End with the result, as the user would see it.",
  ].join("\n");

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
  /** Stops a thread and archives it; one already gone is let be. */
  const close = Effect.fn("SkillDrafts.close")(function* (threadId: ThreadId) {
    for (const type of ["thread.stop", "thread.archive"] as const) {
      const id = yield* uuid;
      yield* threads
        .dispatch({ type, commandId: CommandId.make(`skill-draft-${type}:${id}`), threadId })
        .pipe(Effect.ignore);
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
    const threadId = ThreadId.make(`skill-draft:${bot.id}:${id}`);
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
        initialMessage: { text: draftRequestMessage(request), attachments: [] },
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

  const tryDraft: SkillDrafts["Service"]["try"] = Effect.fn("SkillDrafts.try")(function* ({
    botId,
    id,
    projectId,
  }) {
    const draft = yield* endTrial({ botId, id });
    if (draft.name === "") {
      return yield* new SkillDraftThreadError({ reason: "The skill has no name yet." });
    }
    const bot = yield* bots.get(botId);
    const modelSelection = yield* modelOf(bot, projectId);
    const threadId = ThreadId.make(`skill-trial:${bot.id}:${yield* uuid}`);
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

  const discard: SkillDrafts["Service"]["discard"] = Effect.fn("SkillDrafts.discard")(
    function* (ref) {
      const draft = yield* bots.skillDraft(ref);
      if (draft.trial !== undefined) yield* close(draft.trial.threadId);
      yield* close(draft.threadId);
      yield* bots.removeSkillDraft(ref);
    },
  );

  return SkillDrafts.of({ start, try: tryDraft, endTrial, discard });
});

export const layer = Layer.effect(SkillDrafts, make);
