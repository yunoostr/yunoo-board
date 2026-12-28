import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { type BotTask, type BotThread, botTasks } from "@yunoo/client-runtime/state/botStatus";
import { isEnvironmentAway } from "@yunoo/client-runtime/state/inbox";
import type { Bot, BotId, BotLayout, EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useReducer } from "react";

import * as Runtime from "../lib/runtime";
import { type BotCacheRecord, cachedBotsAtom, saveBotCache } from "./bot-cache";
import {
  type BotDirectory,
  buildBotDirectory,
  type DirectoryBot,
  type BotLookup,
  type DirectoryEnvironment,
  directoryBot,
  directoryBots,
  nextMoodExpiry,
  resolveBotLookup,
  threadsWithoutBot,
} from "./bot-directory.logic";
import { botEnvironment } from "./bots";
import { useConnectionsReady } from "./workspace";
import { environmentPresentations } from "./presentation";
import { environmentThreadShells } from "./threads";

interface LiveBots {
  readonly bots: ReadonlyArray<Bot> | null;
  readonly layout: BotLayout | null;
}

const NO_LIVE_BOTS: LiveBots = { bots: null, layout: null };

/**
 * What the server last sent of one environment's bots. A subscription that lost its connection
 * keeps its last success, so this holds while the machine is away.
 */
const liveBotsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): LiveBots => {
    const bots = AsyncResult.getOrElse(
      get(botEnvironment.list({ environmentId, input: {} })),
      () => null,
    );
    if (bots === null) return NO_LIVE_BOTS;
    const layout = AsyncResult.getOrElse(
      get(botEnvironment.layout({ environmentId, input: {} })),
      () => null,
    );
    return { bots, layout };
  }).pipe(
    Atom.withEquality<LiveBots>((a, b) => a.bots === b.bots && a.layout === b.layout),
    Atom.withLabel(`mobile-live-bots:${environmentId}`),
  ),
);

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

/** The enabled environments in the order of the catalog, each with its bots, live or cached. */
export const botEnvironmentsAtom = Atom.make((get): ReadonlyArray<DirectoryEnvironment> =>
  [...get(environmentPresentations.presentationsAtom)].flatMap(([environmentId, presentation]) => {
    if (!presentation.entry.enabled) return [];
    const live = get(liveBotsAtom(environmentId));
    // Until the server has sent the list and the layout, the saved ones stand in, so the order holds.
    const cached =
      live.bots === null || live.layout === null
        ? AsyncResult.getOrElse(get(cachedBotsAtom(environmentId)), () => null)
        : null;
    return [
      {
        environmentId,
        label: presentation.entry.target.label,
        bots: live.bots ?? cached?.bots ?? null,
        layout: live.layout ?? cached?.layout ?? null,
        offline: presentation.connection.phase !== "connected",
        away: isEnvironmentAway(presentation.connection.phase),
        fromCache: live.bots === null && cached !== null,
      },
    ];
  }),
).pipe(
  Atom.withEquality<ReadonlyArray<DirectoryEnvironment>>(sameEnvironments),
  Atom.withLabel("mobile-bot-environments"),
);

/**
 * What to save for an environment: the live list with the live layout, or with the saved one
 * while the layout has not arrived, so an earlier order is not lost. Null until the list is here
 * and the saved record has loaded.
 */
const botRecordToSaveAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): BotCacheRecord | null => {
    const { bots, layout } = get(liveBotsAtom(environmentId));
    if (bots === null) return null;
    if (layout !== null) return { bots, layout };
    const saved = get(cachedBotsAtom(environmentId));
    return saved._tag === "Initial"
      ? null
      : { bots, layout: AsyncResult.getOrElse(saved, () => null)?.layout ?? null };
  }).pipe(
    Atom.withEquality<BotCacheRecord | null>(
      (a, b) => a === b || (a !== null && b !== null && a.bots === b.bots && a.layout === b.layout),
    ),
  ),
);

const botEnvironmentIdsAtom = Atom.make((get): ReadonlyArray<EnvironmentId> =>
  get(botEnvironmentsAtom).map((environment) => environment.environmentId),
).pipe(
  Atom.withEquality<ReadonlyArray<EnvironmentId>>(
    (a, b) => a.length === b.length && a.every((id, index) => id === b[index]),
  ),
);

/** Saves each environment's bots as they arrive, for the next start while the machine is away. */
const botCacheWriterAtom = Atom.make((get) => {
  for (const environmentId of get(botEnvironmentIdsAtom)) {
    get.subscribe(
      botRecordToSaveAtom(environmentId),
      (record) => {
        if (record !== null) void Runtime.runtime.runPromise(saveBotCache(environmentId, record));
      },
      { immediate: true },
    );
  }
  return null;
}).pipe(Atom.withLabel("mobile-bot-cache-writer"));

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
 * The bots of the chosen environment (null: all), grouped and ordered as on the desktop.
 * Mounting it also keeps the bots of every environment saved for an offline start.
 */
export function useBotDirectory(selection: EnvironmentId | null): BotDirectory {
  useAtomMount(botCacheWriterAtom);
  const environments = useAtomValue(botEnvironmentsAtom);
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  return useAtLapse(
    (now) => buildBotDirectory({ environments, shells, selection, now }),
    (directory) => nextMoodExpiry(directoryBots(directory)),
  );
}

/** The threads no bot owns, newest first; `shells` stands in for the listed ones. */
export function useThreadsWithoutBot(
  selection: EnvironmentId | null = null,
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

const NO_BOTS: ReadonlyArray<Bot> = [];

/** One environment's bots, live or saved; none until they are here. */
export function useEnvironmentBots(environmentId: EnvironmentId): ReadonlyArray<Bot> {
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
