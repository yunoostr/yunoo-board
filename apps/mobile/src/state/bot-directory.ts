import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { type BotTask, type BotThread, botTasks } from "@yunoo/client-runtime/state/botStatus";
import { isEnvironmentAway } from "@yunoo/client-runtime/state/inbox";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useReducer } from "react";

import { projectFaviconDatabaseCache } from "../lib/projectFaviconDatabaseCache";
import {
  type BotDirectory,
  buildBotDirectory,
  type DirectoryBot,
  type BotLookup,
  type DirectoryEnvironment,
  directoryBot,
  directoryBots,
  knownBots,
  nextMoodExpiry,
  resolveBotLookup,
  type EnvironmentSelection,
  threadsWithoutBot,
} from "./bot-directory.logic";
import { shownBotsAtom } from "./bots";
import { useConnectionsReady } from "./workspace";
import { environmentPresentations } from "./presentation";
import { environmentThreadShells } from "./threads";

const sameEnvironments = (
  a: ReadonlyArray<DirectoryEnvironment>,
  b: ReadonlyArray<DirectoryEnvironment>,
) =>
  a.length === b.length &&
  a.every((entry, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      entry.environmentId === other.environmentId &&
      entry.label === other.label &&
      entry.bots === other.bots &&
      entry.layout === other.layout &&
      entry.offline === other.offline &&
      entry.away === other.away &&
      entry.fromCache === other.fromCache
    );
  });

/** The enabled environments in the order of the catalog, each with its bots, live or kept. */
export const botEnvironmentsAtom = Atom.make((get): ReadonlyArray<DirectoryEnvironment> =>
  [...get(environmentPresentations.presentationsAtom)].flatMap(([environmentId, presentation]) => {
    if (!presentation.entry.enabled) return [];
    const { bots, layout, kept, failed } = get(shownBotsAtom(environmentId));
    return [
      {
        environmentId,
        label: presentation.entry.target.label,
        bots,
        layout,
        offline: presentation.connection.phase !== "connected",
        // A server that refuses its bots will not send them either: nothing is left to wait for.
        away: failed || isEnvironmentAway(presentation.connection.phase),
        fromCache: kept,
      },
    ];
  }),
).pipe(
  Atom.withEquality<ReadonlyArray<DirectoryEnvironment>>(sameEnvironments),
  Atom.withLabel("mobile-bot-environments"),
);

const knownBotsAtom = Atom.map(botEnvironmentsAtom, knownBots).pipe(
  Atom.withLabel("mobile-known-bots"),
);

/** Every bot this phone knows, to tell whose an automation is. */
export const useKnownBots = () => useAtomValue(knownBotsAtom);

/** Drops the photo this device kept of a bot once the bot shows a drawn character instead. */
const botPhotoCleanupAtom = Atom.make((get) => {
  get.subscribe(
    botEnvironmentsAtom,
    (environments) => {
      for (const { environmentId, bots, fromCache } of environments) {
        if (fromCache) continue;
        for (const bot of bots ?? []) {
          if (bot.picture.kind !== "image") {
            projectFaviconDatabaseCache.forgetBotPhoto({ environmentId, botId: bot.id });
          }
        }
      }
    },
    { immediate: true },
  );
  return null;
}).pipe(Atom.withLabel("mobile-bot-photo-cleanup"));

// The tick keys the compiler's cache: a zero-argument Date.now() would be read once and kept.
const readClock = (_tick: number) => Date.now();

/** Builds a value from the clock and builds it again when its next mood lapses; nothing runs while idle. */
function useAtLapse<T>(build: (now: number) => T, lapsesAt: (value: T) => number | null): T {
  const [tick, rerender] = useReducer((count: number) => count + 1, 0);
  const value = build(readClock(tick));
  const lapse = lapsesAt(value);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timeout is an external clock; the render only re-reads it
  useEffect(() => {
    if (lapse === null) return;
    const timer = setTimeout(rerender, Math.max(0, lapse - Date.now()));
    return () => clearTimeout(timer);
  }, [lapse]);
  return value;
}

/**
 * The bots of the chosen environments, grouped and ordered as on the desktop.
 */
export function useBotDirectory(selection: EnvironmentSelection): BotDirectory {
  useAtomMount(botPhotoCleanupAtom);
  const environments = useAtomValue(botEnvironmentsAtom);
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  return useAtLapse(
    (now) => buildBotDirectory({ environments, shells, selection, now }),
    (directory) => nextMoodExpiry(directoryBots(directory)),
  );
}

/** The threads no bot owns, newest first; `shells` stands in for the listed ones. */
export function useThreadsWithoutBot(
  selection: EnvironmentSelection = null,
  shells?: ReadonlyArray<BotThread>,
) {
  const environments = useAtomValue(botEnvironmentsAtom);
  const listed = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  return threadsWithoutBot(shells ?? listed, environments, selection);
}

/** One bot as the directory shows it; null while its environment has not sent it. */
export function useBot(environmentId: EnvironmentId, botId: BotId): DirectoryBot | null {
  const environments = useAtomValue(botEnvironmentsAtom);
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  return useAtLapse(
    (now) => {
      const environment = environments.find((entry) => entry.environmentId === environmentId);
      const bot = environment?.bots?.find((entry) => entry.id === botId);
      return environment === undefined || bot === undefined
        ? null
        : directoryBot(environment, bot, shells, now);
    },
    (entry) => entry?.moodExpiresAt ?? null,
  );
}

const NO_BOTS: ReadonlyArray<ShownBot> = [];

/** One environment's bots, live or saved; none until they are here. */
export function useEnvironmentBots(environmentId: EnvironmentId | null): ReadonlyArray<ShownBot> {
  const environments = useAtomValue(botEnvironmentsAtom);
  return environments.find((entry) => entry.environmentId === environmentId)?.bots ?? NO_BOTS;
}

/** `useBot` that tells a bot not sent yet, or gone, from one whose machine does not answer. */
export function useBotLookup(environmentId: EnvironmentId, botId: BotId): BotLookup {
  const environments = useAtomValue(botEnvironmentsAtom);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const ready = useConnectionsReady();
  const disabled = presentations.get(environmentId)?.entry.enabled === false;
  return useAtLapse(
    (now) =>
      resolveBotLookup({
        environment: environments.find((entry) => entry.environmentId === environmentId),
        disabled,
        ready,
        botId,
        shells,
        now,
      }),
    (lookup) => (lookup.status === "found" ? lookup.entry.moodExpiresAt : null),
  );
}

/** The tasks of one bot, with their subagents and workers. */
export function useBotTasks(environmentId: EnvironmentId, botId: BotId): ReadonlyArray<BotTask> {
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  return botTasks(shells, environmentId, botId);
}
