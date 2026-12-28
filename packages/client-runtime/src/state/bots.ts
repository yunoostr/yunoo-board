import {
  type Bot,
  type BotEvent,
  type BotGroupId,
  type BotId,
  type BotLayout,
  WS_METHODS,
} from "@yunoo/contracts";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { keepBotLayout, keepBotList } from "./shownBots.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
  serverFeatureStatus,
  type ServerFeatureStatus,
} from "./runtime.ts";

const oldestFirst = (left: Bot, right: Bot) =>
  left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);

/** Bots stay in the order they were made, whichever event arrives. */
export function applyBotEvent(bots: ReadonlyArray<Bot>, event: BotEvent): ReadonlyArray<Bot> {
  switch (event.type) {
    case "snapshot":
      return [...event.list.bots].sort(oldestFirst);
    case "removed":
      return bots.filter((bot) => bot.id !== event.id);
    case "upserted":
      return [...bots.filter((bot) => bot.id !== event.bot.id), event.bot].sort(oldestFirst);
  }
}

/**
 * `ready` once a layout arrived (a later failure keeps it); `unsupported` when the first
 * subscription died on an unknown request tag (a server older than 0.4.1); `failed` otherwise.
 */
export type BotLayoutStatus = ServerFeatureStatus;
export const botLayoutStatus: (
  result: AsyncResult.AsyncResult<BotLayout, unknown>,
) => BotLayoutStatus = serverFeatureStatus;

/**
 * The layout with every bot named once: the ones it does not know come last among the ungrouped,
 * in the order given, and the names of bots that are gone drop out.
 */
export function completeBotLayout(
  bots: ReadonlyArray<Pick<Bot, "id">>,
  layout: BotLayout,
): BotLayout {
  const known = new Set<BotId>(bots.map((bot) => bot.id));
  const named = new Set<BotId>();
  const kept = (ids: ReadonlyArray<BotId>) =>
    ids.filter((id) => known.has(id) && !named.has(id) && named.add(id));
  const groups = layout.groups.map((group) => ({ ...group, botIds: kept(group.botIds) }));
  const ungrouped = [
    ...kept(layout.ungrouped),
    ...bots.map((bot) => bot.id).filter((id) => !named.has(id)),
  ];
  return { ungrouped, groups };
}

const withoutBot = (layout: BotLayout, botId: BotId): BotLayout => ({
  ungrouped: layout.ungrouped.filter((id) => id !== botId),
  groups: layout.groups.map((group) => ({
    ...group,
    botIds: group.botIds.filter((id) => id !== botId),
  })),
});

/** Puts a bot at `index` of a group, or of the ungrouped for a null group; past the end is the end. */
export function moveBotInLayout(
  layout: BotLayout,
  botId: BotId,
  groupId: BotGroupId | null,
  index: number,
): BotLayout {
  const rest = withoutBot(layout, botId);
  const insert = (ids: ReadonlyArray<BotId>) => [
    ...ids.slice(0, index),
    botId,
    ...ids.slice(index),
  ];
  return groupId === null
    ? { ...rest, ungrouped: insert(rest.ungrouped) }
    : {
        ...rest,
        groups: rest.groups.map((group) =>
          group.id === groupId ? { ...group, botIds: insert(group.botIds) } : group,
        ),
      };
}

export function addBotGroup(layout: BotLayout, id: BotGroupId, name: string): BotLayout {
  return { ...layout, groups: [...layout.groups, { id, name, botIds: [] }] };
}

export function renameBotGroup(layout: BotLayout, id: BotGroupId, name: string): BotLayout {
  return {
    ...layout,
    groups: layout.groups.map((group) => (group.id === id ? { ...group, name } : group)),
  };
}

/** The bots of the removed group stay, last among the ungrouped. */
export function removeBotGroup(layout: BotLayout, id: BotGroupId): BotLayout {
  const removed = layout.groups.find((group) => group.id === id);
  return {
    ungrouped: [...layout.ungrouped, ...(removed?.botIds ?? [])],
    groups: layout.groups.filter((group) => group.id !== id),
  };
}

export function createBotEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  /** `keepOnDevice`: saves the list and its order for `createShownBotsAtomFamily`. */
  options: { readonly keepOnDevice?: boolean } = {},
) {
  const list = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:bots:list",
    tag: WS_METHODS.botsSubscribe,
    transform: (events) =>
      events.pipe(
        Stream.scan((): ReadonlyArray<Bot> => [], applyBotEvent),
        // The server sends the whole list first; the empty seed is not a state of its own.
        Stream.drop(1),
        options.keepOnDevice === true ? keepBotList : (bots) => bots,
      ),
  });
  const skillLibraryChanges = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:bots:skill-library-changes",
    tag: WS_METHODS.botsSkillLibraryChanges,
  });
  // The server already writes one bot at a time; this keeps a field's saves in the order typed.
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
  };
  return {
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:create",
      tag: WS_METHODS.botsCreate,
      concurrency,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:update",
      tag: WS_METHODS.botsUpdate,
      concurrency,
    }),
    setPicture: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:set-picture",
      tag: WS_METHODS.botsSetPicture,
      concurrency,
    }),
    createSkill: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:create-skill",
      tag: WS_METHODS.botsCreateSkill,
      concurrency,
    }),
    setSkillCategory: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:set-skill-category",
      tag: WS_METHODS.botsSetSkillCategory,
      concurrency,
    }),
    /** A skill folder for the editor, read each time it opens; as an edit, it asks to write. */
    readSkillFiles: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:read-skill-files",
      tag: WS_METHODS.botsReadSkillFiles,
      concurrency,
    }),
    saveSkill: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:save-skill",
      tag: WS_METHODS.botsSaveSkill,
      concurrency,
    }),
    shareSkill: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:share-skill",
      tag: WS_METHODS.botsShareSkill,
      concurrency,
    }),
    importSkill: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:import-skill",
      tag: WS_METHODS.botsImportSkill,
      concurrency,
    }),
    /** The bot's main chat; the server creates it in the bot's folder the first time. */
    openMainThread: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:open-main-thread",
      tag: WS_METHODS.botsOpenMainThread,
      concurrency,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:delete",
      tag: WS_METHODS.botsDelete,
      concurrency,
    }),
    /** Every bot of the environment, kept current by `bots.subscribe`. */
    list,
    /** The owner's order and groups, kept current by `bots.layoutSubscribe`. */
    layout: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:bots:layout",
      tag: WS_METHODS.botsLayoutSubscribe,
      // A server older than 0.4.1 ends it with a defect; once updated, it answers.
      retryFailureOnNewSession: true,
      transform: (layouts) =>
        options.keepOnDevice === true ? layouts.pipe(keepBotLayout) : layouts,
    }),
    /** Replaces the whole layout; saves go one at a time, so the last one sent stays. */
    setLayout: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:set-layout",
      tag: WS_METHODS.botsSetLayout,
      concurrency,
    }),
    /** A bot with its instructions, read again whenever the list changes. */
    details: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:details",
      tag: WS_METHODS.botsGet,
      refreshTrigger: ({ environmentId }) => list({ environmentId, input: {} }),
    }),
    /** The skills a bot can take; read again whenever the bot changes, as a new skill enables itself. */
    skills: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:skills",
      tag: WS_METHODS.botsListSkills,
      refreshTrigger: ({ environmentId }) => list({ environmentId, input: {} }),
    }),
    /**
     * Every skill of the machine by name; read again each time the server says it may read
     * differently: a bot changed, a category was chosen, a skill was shared.
     */
    skillLibrary: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:skill-library",
      tag: WS_METHODS.botsSkillLibrary,
      refreshTrigger: ({ environmentId }) => skillLibraryChanges({ environmentId, input: {} }),
    }),
    /** The skills bots are writing, read on every visit: a bot writes them meanwhile. */
    skillDrafts: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:skill-drafts",
      tag: WS_METHODS.botsSkillDrafts,
      staleTimeMs: 0,
    }),
    startSkillDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:start-skill-draft",
      tag: WS_METHODS.botsStartSkillDraft,
      concurrency,
    }),
    /** A public repository read in memory at one commit; nothing is written. */
    githubPreview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:github-preview",
      tag: WS_METHODS.botsGithubPreview,
      concurrency,
    }),
    /** What was read, to the byte, given to the bots picked. */
    githubInstall: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:github-install",
      tag: WS_METHODS.botsGithubInstall,
      concurrency,
    }),
    githubUpdatePreview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:github-update-preview",
      tag: WS_METHODS.botsGithubUpdatePreview,
      concurrency,
    }),
    githubGoBack: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:github-go-back",
      tag: WS_METHODS.botsGithubGoBack,
      concurrency,
    }),
    /** Where a skill came from on GitHub and whether its folder moved on, asked once a day. */
    githubUpdate: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:github-update",
      tag: WS_METHODS.botsGithubUpdate,
      refreshTrigger: ({ environmentId }) => skillLibraryChanges({ environmentId, input: {} }),
    }),
    /** A bot's draft that brings a skill's versions together; nothing else is written. */
    mergeSkill: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:merge-skill",
      tag: WS_METHODS.botsMergeSkill,
      concurrency,
    }),
    /** A draft's files, read when its bot's turn ends: the bot writes them on disk. */
    readSkillDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:read-skill-draft",
      tag: WS_METHODS.botsReadSkillDraft,
      concurrency,
    }),
    writeSkillDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:write-skill-draft",
      tag: WS_METHODS.botsWriteSkillDraft,
      concurrency,
    }),
    discardSkillDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:discard-skill-draft",
      tag: WS_METHODS.botsDiscardSkillDraft,
      concurrency,
    }),
    trySkillDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:try-skill-draft",
      tag: WS_METHODS.botsTrySkillDraft,
      concurrency,
    }),
    endSkillTrial: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:end-skill-trial",
      tag: WS_METHODS.botsEndSkillTrial,
      concurrency,
    }),
    /**
     * A SKILL.md and its folder's files, read on every visit and again when the library changes:
     * keeping, reverting or undoing a version rewrites the folder under an open page.
     */
    skillContent: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:skill-content",
      tag: WS_METHODS.botsReadSkill,
      staleTimeMs: 0,
      refreshTrigger: ({ environmentId }) => skillLibraryChanges({ environmentId, input: {} }),
    }),
    skillSyncPlan: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:skill-sync-plan",
      tag: WS_METHODS.botsSkillSyncPlan,
      concurrency,
    }),
    skillSyncApply: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:skill-sync-apply",
      tag: WS_METHODS.botsSkillSyncApply,
      concurrency,
    }),
    skillSyncRestore: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:skill-sync-restore",
      tag: WS_METHODS.botsSkillSyncRestore,
      concurrency,
    }),
    skillSyncRevert: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:skill-sync-revert",
      tag: WS_METHODS.botsSkillSyncRevert,
      concurrency,
    }),
    skillSyncPrune: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:skill-sync-prune",
      tag: WS_METHODS.botsSkillSyncPrune,
      concurrency,
    }),
    /** How much room a skill's backups take; read on every visit. */
    skillSyncBackups: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:skill-sync-backups",
      tag: WS_METHODS.botsSkillSyncBackups,
      staleTimeMs: 0,
      refreshTrigger: ({ environmentId }) => skillLibraryChanges({ environmentId, input: {} }),
    }),
    skillSyncRevertPlan: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:skill-sync-revert-plan",
      tag: WS_METHODS.botsSkillSyncRevertPlan,
      concurrency,
    }),
    /** Which version a skill keeps and whether a copy changed; read on every visit, as disk may change. */
    skillSyncState: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:skill-sync-state",
      tag: WS_METHODS.botsSkillSyncState,
      staleTimeMs: 0,
      refreshTrigger: ({ environmentId }) => skillLibraryChanges({ environmentId, input: {} }),
    }),
    /** `MEMORY.md` or one note, read on every visit: the bot writes them between visits. */
    memory: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:memory",
      tag: WS_METHODS.botsReadMemory,
      staleTimeMs: 0,
    }),
  };
}
