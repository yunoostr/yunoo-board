import { type Bot, type BotEvent, type BotYunooPicture, WS_METHODS } from "@yunoo/contracts";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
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
    importSkill: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:import-skill",
      tag: WS_METHODS.botsImportSkill,
      concurrency,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bots:delete",
      tag: WS_METHODS.botsDelete,
      concurrency,
    }),
    /** Every bot of the environment, kept current by `bots.subscribe`. */
    list,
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
    /** `MEMORY.md` or one note, read on every visit: the bot writes them between visits. */
    memory: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:bots:memory",
      tag: WS_METHODS.botsReadMemory,
      staleTimeMs: 0,
    }),
  };
}
