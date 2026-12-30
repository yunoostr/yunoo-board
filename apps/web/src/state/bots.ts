import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  type BotLayoutStatus,
  botLayoutStatus,
  completeBotLayout,
  createBotEnvironmentAtoms,
} from "@yunoo/client-runtime/state/bots";
import type { EnvironmentConnectionPhase } from "@yunoo/client-runtime/connection";
import type { KnownBots } from "@yunoo/client-runtime/state/automations-by-bot";
import { createBotMailEnvironmentAtoms } from "@yunoo/client-runtime/state/botMail";
import { createShownBotsAtomFamily } from "@yunoo/client-runtime/state/shown-bots";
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
import type { SidebarBot } from "../components/sidebar/botProjectScope.logic";
import { connectionAtomRuntime } from "../connection/runtime";
import { saveBotLayout, shownBotLayout, useBotLayoutPendingStore } from "./botLayoutPending";
import { environmentAtomList, environmentIdsKey } from "./environmentAtomList";
import { useConnectedEnvironmentIds, useEnvironments } from "./environments";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSummaries } from "./presentation";
import { primaryEnvironmentIdAtom, primarySignedOutAtom } from "./primaryEnvironment";
import { expectsPrimaryEnvironment } from "./shell";
import { environmentQueryDataAtom, useEnvironmentQuery, useEnvironmentQueryData } from "./query";
import { useEnvironmentScope } from "./session";
import { useAtomCommand } from "./use-atom-command";

export const botEnvironment = createBotEnvironmentAtoms(connectionAtomRuntime, {
  keepOnDevice: true,
});

const shownBotsAtom = createShownBotsAtomFamily(
  connectionAtomRuntime,
  botEnvironment,
  Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get) => get(primarySignedOutAtom) && get(primaryEnvironmentIdAtom) === environmentId,
    ),
  ),
);

export const botMailEnvironment = createBotMailEnvironmentAtoms(connectionAtomRuntime);

const NO_BOTS: ReadonlyArray<Bot> = [];
const NO_MAIL: ReadonlyArray<BotMessage> = [];
const NO_LAYOUT: BotLayout = { ungrouped: [], groups: [] };

/** The mail between the bots of one environment's server, oldest first. */
export function useBotMail(environmentId: EnvironmentId | null): ReadonlyArray<BotMessage> {
  return useLoadedBotMail(environmentId) ?? NO_MAIL;
}

/** The same mail, or null until the server has sent it. */
export function useLoadedBotMail(
  environmentId: EnvironmentId | null,
): ReadonlyArray<BotMessage> | null {
  return useEnvironmentQueryData(
    environmentId === null ? null : botMailEnvironment.list({ environmentId, input: {} }),
  );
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

export const environmentBotsAtom = Atom.make((get): EnvironmentBots => {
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

/** One environment's bots in the sidebar: the server's, or the ones this device kept until then. */
interface SidebarBotList {
  readonly environmentId: EnvironmentId;
  readonly layout: BotLayout;
  /** False until the server's own list and order are there: nothing can be moved before. */
  readonly live: boolean;
  /** The environment is disconnected: its rows are only a memory, and open nothing. */
  readonly away: boolean;
}

/** An environment that is still expected to answer. */
interface SidebarBotWait {
  readonly key: string;
  /** Null for the app's own server, before it has said its name. */
  readonly label: string | null;
}

interface SidebarBotNote {
  readonly key: string;
  readonly label: string;
  /** `away`: its last known bots are listed; `hidden`: it has none to list; `failed`: it answered with an error. */
  readonly kind: "away" | "hidden" | "failed";
}

export interface SidebarBots {
  readonly entries: ReadonlyArray<SidebarBot>;
  readonly lists: ReadonlyArray<SidebarBotList>;
  /** Nothing is known of their bots yet. */
  readonly waiting: ReadonlyArray<SidebarBotWait>;
  /** Everyone still expected to answer: the ones above, and the ones whose kept bots are listed. */
  readonly unanswered: ReadonlyArray<SidebarBotWait>;
  /** What to say of the environments that will not answer for now. */
  readonly notes: ReadonlyArray<SidebarBotNote>;
  /** Every environment that is there has answered that it has no bot. */
  readonly nobody: boolean;
}

/** The phases in which an environment answers nothing for now. */
export const AWAY_PHASES: ReadonlySet<EnvironmentConnectionPhase> = new Set([
  "offline",
  "reconnecting",
  "error",
]);

const sidebarBotsAtom = Atom.make((get): SidebarBots => {
  const entries: Array<SidebarBot> = [];
  const lists: Array<SidebarBotList> = [];
  const waiting: Array<SidebarBotWait> = [];
  const remembered: Array<SidebarBotWait> = [];
  const notes: Array<SidebarBotNote> = [];
  // Machines that are often offline: worth a word only when nothing else fills the list.
  const quiet: Array<SidebarBotNote> = [];
  let answered = 0;
  if (get(primaryEnvironmentIdAtom) === null && expectsPrimaryEnvironment()) {
    waiting.push({ key: "primary", label: null });
  }
  for (const environment of get(environmentSummaries.environmentsAtom)) {
    if (!environment.isEnabled) continue;
    const { environmentId, environmentLabel: label } = environment;
    const note = { key: environmentId, label };
    const away = AWAY_PHASES.has(environment.connectionState);
    const { bots, layout, kept, live, failed } = get(shownBotsAtom(environmentId));
    if (bots === null) {
      if (away) {
        (environment.isExpectedOffline === true ? quiet : notes).push({ ...note, kind: "hidden" });
      } else if (failed || environment.connectionState === "unsupported") {
        notes.push({ ...note, kind: "failed" });
      } else waiting.push(note);
      continue;
    }
    if (bots.length === 0) {
      answered += 1;
      continue;
    }
    if (away) notes.push({ ...note, kind: "away" });
    else if (kept) remembered.push(note);
    const complete = completeBotLayout(bots, layout ?? NO_LAYOUT);
    lists.push({ environmentId, layout: complete, live, away });
    const byId = new Map(bots.map((bot) => [bot.id, bot]));
    for (const id of [...complete.ungrouped, ...complete.groups.flatMap((group) => group.botIds)]) {
      const bot = byId.get(id);
      if (bot !== undefined) entries.push({ environmentId, bot });
    }
  }
  if (entries.length + answered + waiting.length + notes.length === 0) notes.push(...quiet);
  return {
    entries,
    lists,
    waiting,
    unanswered: [...waiting, ...remembered],
    notes,
    nobody: answered > 0 && entries.length === 0 && waiting.length === 0 && notes.length === 0,
  };
}).pipe(
  Atom.withEquality<SidebarBots>(
    (a, b) =>
      a.entries.length === b.entries.length &&
      a.entries.every((entry, index) => entry.bot === b.entries[index]?.bot) &&
      JSON.stringify([a.lists, a.waiting, a.unanswered, a.notes, a.nobody]) ===
        JSON.stringify([b.lists, b.waiting, b.unanswered, b.notes, b.nobody]),
  ),
  Atom.withLabel("web-sidebar-bots"),
);

/**
 * The bots as the sidebar lists them. Unlike `useEnvironmentBots`, it starts with the ones this
 * device kept, so they are there before any server answers; a layout just saved shows at once.
 */
export function useSidebarBots(): SidebarBots {
  const shown = useAtomValue(sidebarBotsAtom);
  const pending = useBotLayoutPendingStore((state) => state.pending);
  return {
    ...shown,
    lists: shown.lists.map((entry) => ({
      ...entry,
      layout: shownBotLayout(entry.layout, pending[entry.environmentId]),
    })),
  };
}

/** The same bots, for a handler. */
export const readSidebarBots = (): SidebarBots => appAtomRegistry.get(sidebarBotsAtom);

const readBotListsAtom = Atom.make((get): ReadonlyArray<EnvironmentId> =>
  get(environmentSummaries.connectedEnvironmentIdsAtom).filter(
    (environmentId) =>
      get(environmentQueryDataAtom(botEnvironment.list({ environmentId, input: {} }))) !== null,
  ),
).pipe(
  Atom.withEquality<ReadonlyArray<EnvironmentId>>(
    (a, b) => a.length === b.length && a.every((id, index) => id === b[index]),
  ),
  Atom.withLabel("web-read-bot-lists"),
);

/** The bots of the sidebar, in its order, with the machines whose list says which were deleted. */
export function useKnownBots(): KnownBots {
  const { entries } = useAtomValue(sidebarBotsAtom);
  return { entries, read: useAtomValue(readBotListsAtom) };
}

/** Reads the kept bots while the app starts, so the sidebar has them when it first draws. */
export function startSidebarBots(): void {
  appAtomRegistry.mount(sidebarBotsAtom);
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
