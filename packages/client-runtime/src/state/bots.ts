import { type Bot, type BotEvent, type BotYunooPicture, WS_METHODS } from "@yunoo/contracts";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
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

/** The file of `packages/shared/assets/yunoo-characters` that draws this yunoo. */
export const yunooCharacterFileName = ({ accessory, color }: BotYunooPicture) =>
  `${accessory}-${color.slice(1)}.svg`;

export function createBotEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const list = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:bots:list",
    tag: WS_METHODS.botsSubscribe,
    transform: (events) =>
      events.pipe(
        Stream.scan((): ReadonlyArray<Bot> => [], applyBotEvent),
        // The server sends the whole list first; the empty seed is not a state of its own.
        Stream.drop(1),
      ),
  });
  return {
    /** Every bot of the environment, kept current by `bots.subscribe`. */
    list,
    /** A bot with its instructions, read again whenever the list changes. */
    details: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:details",
      tag: WS_METHODS.botsGet,
      refreshTrigger: ({ environmentId }) => list({ environmentId, input: {} }),
    }),
    /** `MEMORY.md` or one note, read on every visit: the bot writes them between visits. */
    memory: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:memory",
      tag: WS_METHODS.botsReadMemory,
      staleTimeMs: 0,
    }),
  };
}
