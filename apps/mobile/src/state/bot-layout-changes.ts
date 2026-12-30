import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { BotLayout, EnvironmentId } from "@yunoo/contracts";

import { appAtomRegistry } from "./atom-registry";
import { shownBotsAtom } from "./bots";

/** What one change makes of the order and groups; null when nothing is left to change. */
export type BotLayoutChange = (
  layout: BotLayout,
  bots: ReadonlyArray<ShownBot>,
) => BotLayout | null;

/** What a machine kept of the last change, newer than the list it shows until that list moves on. */
interface KeptLayout {
  readonly layout: BotLayout;
  /** The orders the list may still show from before it. */
  readonly older: ReadonlySet<string>;
  readonly forget: () => void;
}

const lastChanges = new Map<EnvironmentId, Promise<void>>();
const keptLayouts = new Map<EnvironmentId, KeptLayout>();
const textOf = (layout: BotLayout | null) => JSON.stringify(layout);

function keep(environmentId: EnvironmentId, layout: BotLayout) {
  const list = shownBotsAtom(environmentId);
  const previous = keptLayouts.get(environmentId);
  previous?.forget();
  const older = new Set(previous?.older);
  if (previous !== undefined) older.add(textOf(previous.layout));
  older.add(textOf(appAtomRegistry.get(list).layout));
  const stop = appAtomRegistry.subscribe(list, (shown) => {
    if (!older.has(textOf(shown.layout))) keptLayouts.get(environmentId)?.forget();
  });
  const forget = () => {
    stop();
    keptLayouts.delete(environmentId);
  };
  keptLayouts.set(environmentId, { layout, older, forget });
}

async function apply(
  environmentId: EnvironmentId,
  change: BotLayoutChange,
  send: (layout: BotLayout) => Promise<BotLayout | null>,
): Promise<boolean> {
  const list = shownBotsAtom(environmentId);
  const { live, bots, layout } = appAtomRegistry.get(list);
  if (!live || bots === null || layout === null) return false;
  const next = change(keptLayouts.get(environmentId)?.layout ?? layout, bots);
  if (next === null) return true;
  const shownSince = new Set<string>();
  const stop = appAtomRegistry.subscribe(
    list,
    (shown) => void shownSince.add(textOf(shown.layout)),
  );
  const stored = await send(next).finally(stop);
  // The list can say it before the answer does: it is then the one to start from.
  if (stored !== null && !shownSince.has(textOf(stored))) keep(environmentId, stored);
  return true;
}

/**
 * Changes the order and groups of a machine's bots, one change at a time: the server replaces the
 * whole order, so each change is worked out only once the one before is answered, from what the
 * server made of it. `send` resolves to what the server stored, or null when it did not. Resolves to
 * false when the order on this phone is not the server's own.
 */
export function changeBotLayout(
  environmentId: EnvironmentId,
  change: BotLayoutChange,
  send: (layout: BotLayout) => Promise<BotLayout | null>,
): Promise<boolean> {
  const before = lastChanges.get(environmentId);
  // The page that asks can close before its turn comes: the list stays up to date without it.
  const release = appAtomRegistry.mount(shownBotsAtom(environmentId));
  const run = (async () => {
    await before;
    return apply(environmentId, change, send);
  })().finally(release);
  const ended = run.then(
    () => {},
    () => {},
  );
  lastChanges.set(environmentId, ended);
  return run;
}
