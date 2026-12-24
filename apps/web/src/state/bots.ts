import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  type BotLayoutStatus,
  botLayoutStatus,
  completeBotLayout,
  createBotEnvironmentAtoms,
} from "@yunoo/client-runtime/state/bots";
import { createBotMailEnvironmentAtoms } from "@yunoo/client-runtime/state/botMail";
import {
  AuthSettingsWriteScope,
  type Bot,
  type BotId,
  type BotLayout,
  type BotMemoryPath,
  type BotMessage,
  type BotSkillName,
  type EnvironmentId,
} from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useContext } from "react";

import {
  resolveCreationEnvironmentId,
  type BotCreationOption,
  type EnvironmentBot,
} from "../components/bots/botAddress.logic";
import { connectionAtomRuntime } from "../connection/runtime";
import { saveBotLayout, shownBotLayout, useBotLayoutPendingStore } from "./botLayoutPending";
import { environmentAtomList, environmentIdsKey } from "./environmentAtomList";
import { useConnectedEnvironmentIds, useEnvironments } from "./environments";
import { environmentSummaries } from "./presentation";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { environmentQueryDataAtom, useEnvironmentQuery, useEnvironmentQueryData } from "./query";
import { useEnvironmentScope } from "./session";
import { useAtomCommand } from "./use-atom-command";

export const botEnvironment = createBotEnvironmentAtoms(connectionAtomRuntime);

export const botMailEnvironment = createBotMailEnvironmentAtoms(connectionAtomRuntime);

const NO_BOTS: ReadonlyArray<Bot> = [];
const NO_MAIL: ReadonlyArray<BotMessage> = [];
const NO_LAYOUT: BotLayout = { ungrouped: [], groups: [] };

/** The mail between the bots of one environment's server, oldest first. */
export function useBotMail(environmentId: EnvironmentId | null): ReadonlyArray<BotMessage> {
  const messages = useEnvironmentQueryData(
    environmentId === null ? null : botMailEnvironment.list({ environmentId, input: {} }),
  );
  return messages ?? NO_MAIL;
}

/** The bots of one environment, oldest first; none for a null environment. */
export function useBotsOf(environmentId: EnvironmentId | null): {
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<Bot>;
  /** False until the server has sent its first list. */
  readonly loaded: boolean;
} {
  const bots = useEnvironmentQueryData(
    environmentId === null ? null : botEnvironment.list({ environmentId, input: {} }),
  );
  return { environmentId, bots: bots ?? NO_BOTS, loaded: bots !== null };
}

/** One environment's bots as the owner ranked them: every bot is named once. */
interface EnvironmentBotLayout {
  readonly environmentId: EnvironmentId;
  readonly layout: BotLayout;
  /** False until the server has sent the layout: `layout` is then the default order, not the saved one. */
  readonly loaded: boolean;
  /** `unsupported`: the server is older than 0.4.1 and cannot order or group bots; `failed`: it did not answer for another reason. */
  readonly status: BotLayoutStatus;
}

const environmentBotLayoutsAtom = Atom.make((get): ReadonlyArray<EnvironmentBotLayout> =>
  get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap((environmentId) => {
    const bots = get(environmentQueryDataAtom(botEnvironment.list({ environmentId, input: {} })));
    if (bots === null || bots.length === 0) return [];
    // Until the layout arrives, the bots keep the order they were made in.
    const result = get(botEnvironment.layout({ environmentId, input: {} }));
    const saved = AsyncResult.getOrElse(result, () => null);
    return [
      {
        environmentId,
        layout: completeBotLayout(bots, saved ?? NO_LAYOUT),
        loaded: saved !== null,
        status: botLayoutStatus(result),
      },
    ];
  }),
).pipe(
  Atom.withEquality<ReadonlyArray<EnvironmentBotLayout>>(
    (a, b) => JSON.stringify(a) === JSON.stringify(b),
  ),
  Atom.withLabel("web-environment-bot-layouts"),
);

/**
 * The owner's order and groups for each connected environment that has bots, with a layout just
 * saved shown at once, before the server sends it back.
 */
export function useBotLayouts(): ReadonlyArray<EnvironmentBotLayout> {
  const servers = useAtomValue(environmentBotLayoutsAtom);
  const pending = useBotLayoutPendingStore((state) => state.pending);
  return servers.map((entry) => ({
    ...entry,
    layout: shownBotLayout(entry.layout, pending[entry.environmentId]),
  }));
}

interface EnvironmentBots {
  /** The bots in the owner's order: per environment, the ungrouped first, then each group. */
  readonly entries: ReadonlyArray<EnvironmentBot>;
  readonly loaded: boolean;
  /** The connected environments that have answered, with their list or an error. */
  readonly answered: ReadonlyArray<EnvironmentId>;
}

function sameEnvironmentBots(a: EnvironmentBots, b: EnvironmentBots): boolean {
  return (
    a.loaded === b.loaded &&
    a.answered.length === b.answered.length &&
    a.answered.every((id, index) => id === b.answered[index]) &&
    a.entries.length === b.entries.length &&
    a.entries.every(
      (entry, index) =>
        entry.environmentId === b.entries[index]?.environmentId &&
        entry.bot === b.entries[index]?.bot,
    )
  );
}

const environmentBotsAtom = Atom.make((get): EnvironmentBots => {
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  const layouts = get(environmentBotLayoutsAtom);
  const entries: Array<EnvironmentBot> = [];
  const answered: Array<EnvironmentId> = [];
  for (const environmentId of connected) {
    const list = botEnvironment.list({ environmentId, input: {} });
    const bots = get(environmentQueryDataAtom(list));
    if (bots !== null) {
      const layout = layouts.find((entry) => entry.environmentId === environmentId)?.layout;
      const byId = new Map(bots.map((bot) => [bot.id, bot]));
      const ids =
        layout === undefined
          ? bots.map((bot) => bot.id)
          : [...layout.ungrouped, ...layout.groups.flatMap((group) => group.botIds)];
      for (const id of ids) {
        const bot = byId.get(id);
        if (bot !== undefined) entries.push({ environmentId, bot });
      }
    }
    if (bots !== null || get(list)._tag !== "Initial") answered.push(environmentId);
  }
  return {
    entries,
    loaded: connected.length > 0 && answered.length === connected.length,
    answered,
  };
}).pipe(
  // The lists keep their identity until a bot changes, so a refetch brings no new render.
  Atom.withEquality<EnvironmentBots>(sameEnvironmentBots),
  Atom.withLabel("web-environment-bots"),
);

/**
 * The bots of every connected environment, in the order of the environments then the owner's ranking.
 * `loaded` is true once each connected environment has answered, with its list or an error.
 */
export function useEnvironmentBots(): EnvironmentBots {
  return useAtomValue(environmentBotsAtom);
}

/**
 * Saves the owner's order and groups of one environment. They show at once; a failure puts the
 * server's layout back and shows as a toast.
 */
export function useSaveBotLayout(): (
  environmentId: EnvironmentId,
  layout: BotLayout,
) => Promise<void> {
  const setLayout = useAtomCommand(botEnvironment.setLayout);
  const registry = useContext(RegistryContext);
  return (environmentId, layout) =>
    saveBotLayout(
      async (sent) => {
        const result = await setLayout({ environmentId, input: sent });
        return result._tag === "Success" ? { stored: result.value } : null;
      },
      environmentId,
      // Read when the owner drops, so the base is the layout the server holds right then.
      registry.get(environmentBotLayoutsAtom).find((entry) => entry.environmentId === environmentId)
        ?.layout ?? NO_LAYOUT,
      layout,
    );
}

interface DisconnectedEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

const disconnectedEnvironmentsAtom = Atom.make((get): ReadonlyArray<DisconnectedEnvironment> =>
  get(environmentSummaries.environmentsAtom).flatMap((environment) =>
    // "connecting" is the start-up state, and a machine that is often offline is not news.
    environment.isEnabled &&
    environment.isExpectedOffline !== true &&
    (environment.connectionState === "offline" ||
      environment.connectionState === "reconnecting" ||
      environment.connectionState === "error")
      ? [{ environmentId: environment.environmentId, label: environment.environmentLabel }]
      : [],
  ),
).pipe(
  Atom.withEquality<ReadonlyArray<DisconnectedEnvironment>>(
    (a, b) =>
      a.length === b.length &&
      a.every(
        (entry, index) =>
          entry.environmentId === b[index]?.environmentId && entry.label === b[index]?.label,
      ),
  ),
  Atom.withLabel("web-disconnected-environments"),
);

/** The enabled environments that are not connected: their bots are hidden until they are back. */
export function useDisconnectedEnvironments(): ReadonlyArray<DisconnectedEnvironment> {
  return useAtomValue(disconnectedEnvironmentsAtom);
}

const botCreatePermissionsAtom = environmentAtomList(
  "web-bot-create-permissions",
  botEnvironment.create.permissionAtom,
);

/** The connected environments New bot can offer, each with whether this session may create there. */
function useBotCreationOptions(): ReadonlyArray<BotCreationOption> {
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const permissions = useAtomValue(botCreatePermissionsAtom(environmentIdsKey(connected)));
  return connected.map((environmentId, index) => ({
    environmentId,
    label: environments.find((entry) => entry.environmentId === environmentId)?.label ?? "",
    canCreate: permissions[index] === true,
  }));
}

/** True when some connected environment lets the user create a bot. */
export function useCanCreateBot(): boolean {
  return useBotCreationOptions().some((option) => option.canCreate);
}

/**
 * Where New bot creates, given the environment the user picked (null: none yet). The choice only
 * shows when more than one environment allows creating a bot.
 */
export function useBotCreation(chosen: EnvironmentId | null): {
  readonly options: ReadonlyArray<BotCreationOption>;
  readonly environmentId: EnvironmentId | null;
  readonly environmentLabel: string | null;
  readonly showChoice: boolean;
  /** The choice, or the line saying where the bot will live when it is not on the primary environment. */
  readonly showEnvironment: boolean;
} {
  const options = useBotCreationOptions();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const environmentId = resolveCreationEnvironmentId(options, primaryEnvironmentId, chosen);
  const showChoice = options.filter((option) => option.canCreate).length > 1;
  return {
    options,
    environmentId,
    environmentLabel:
      options.find((option) => option.environmentId === environmentId)?.label ?? null,
    showChoice,
    showEnvironment:
      showChoice ||
      (options.length > 1 && environmentId !== null && environmentId !== primaryEnvironmentId),
  };
}

/** The bot with its `SOUL.md` instructions. */
export function useBotDetails(environmentId: EnvironmentId | null, id: BotId) {
  return useEnvironmentQuery(
    environmentId === null ? null : botEnvironment.details({ environmentId, input: { id } }),
  );
}

/** The skills the bot can take: its own folder, Claude Code, and its projects. */
export function useBotSkills(environmentId: EnvironmentId | null, id: BotId | null) {
  return useEnvironmentQuery(
    environmentId === null || id === null
      ? null
      : botEnvironment.skills({ environmentId, input: { id } }),
  );
}

/** Every skill of the environment's machine, by name, with its versions and bots. */
export function useSkillLibrary(environmentId: EnvironmentId | null) {
  return useEnvironmentQuery(
    environmentId === null ? null : botEnvironment.skillLibrary({ environmentId, input: {} }),
  );
}

/** The skills bots are writing, so the Atelier can offer to resume one. */
/** The drafts bots are writing; only for whoever may change settings, as the server says. */
export function useSkillDrafts(environmentId: EnvironmentId | null) {
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  return useEnvironmentQuery(
    environmentId === null || !canWrite
      ? null
      : botEnvironment.skillDrafts({ environmentId, input: {} }),
  );
}

/** One version's SKILL.md and the files of its folder; a null path reads nothing. */
export function useSkillContent(environmentId: EnvironmentId | null, path: string | null) {
  return useEnvironmentQuery(
    environmentId === null || path === null
      ? null
      : botEnvironment.skillContent({ environmentId, input: { path } }),
  );
}

/** Where a skill came from on GitHub, and whether a newer commit changed it. */
export function useSkillGithubUpdate(environmentId: EnvironmentId | null, name: BotSkillName) {
  return useEnvironmentQuery(
    environmentId === null ? null : botEnvironment.githubUpdate({ environmentId, input: { name } }),
  );
}

/** How much room a skill's backups take. */
export function useSkillSyncBackups(environmentId: EnvironmentId | null, name: BotSkillName) {
  return useEnvironmentQuery(
    environmentId === null
      ? null
      : botEnvironment.skillSyncBackups({ environmentId, input: { name } }),
  );
}

/** The version a skill keeps everywhere, if one was chosen. */
export function useSkillSyncState(environmentId: EnvironmentId | null, name: BotSkillName) {
  return useEnvironmentQuery(
    environmentId === null
      ? null
      : botEnvironment.skillSyncState({ environmentId, input: { name } }),
  );
}

/** `MEMORY.md` or one file of `memory/`; a null path reads nothing. */
export function useBotMemory(
  environmentId: EnvironmentId | null,
  id: BotId,
  path: BotMemoryPath | null,
) {
  return useEnvironmentQuery(
    environmentId === null || path === null
      ? null
      : botEnvironment.memory({ environmentId, input: { id, path } }),
  );
}
