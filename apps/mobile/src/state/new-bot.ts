import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import type { BotLayout, EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useContext, useRef } from "react";

import { botEnvironment } from "./bots";
import {
  type BotCreationOption,
  createAndPlaceBot,
  type EnvironmentBotsSnapshot,
  type NewBotOutcome,
  type NewBotRequest,
  newBotCreationMemory,
} from "./new-bot.logic";
import { environmentPresentations } from "./presentation";
import { useAtomCommand } from "./use-atom-command";

const sameOptions = (a: ReadonlyArray<BotCreationOption>, b: ReadonlyArray<BotCreationOption>) =>
  a.length === b.length &&
  a.every(
    (option, index) =>
      option.environmentId === b[index]?.environmentId &&
      option.label === b[index]?.label &&
      option.canCreate === b[index]?.canCreate,
  );

const botCreationOptionsAtom = Atom.make((get): ReadonlyArray<BotCreationOption> =>
  [...get(environmentPresentations.presentationsAtom)].flatMap(([environmentId, presentation]) =>
    presentation.entry.enabled
      ? [
          {
            environmentId,
            label: presentation.entry.target.label,
            canCreate:
              presentation.connection.phase === "connected" &&
              get(botEnvironment.create.permissionAtom(environmentId)),
          },
        ]
      : [],
  ),
).pipe(
  Atom.withEquality<ReadonlyArray<BotCreationOption>>(sameOptions),
  Atom.withLabel("mobile-bot-creation-options"),
);

/** The enabled environments, each with whether a bot can be created there now. */
export function useBotCreationOptions(): ReadonlyArray<BotCreationOption> {
  return useAtomValue(botCreationOptionsAtom);
}

const NO_BOTS: EnvironmentBotsSnapshot = { bots: null, layout: null };

const environmentBotsAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get): EnvironmentBotsSnapshot => {
    if (environmentId === null) return NO_BOTS;
    return {
      bots: AsyncResult.getOrElse(
        get(botEnvironment.list({ environmentId, input: {} })),
        () => null,
      ),
      layout: AsyncResult.getOrElse(
        get(botEnvironment.layout({ environmentId, input: {} })),
        () => null,
      ),
    };
  }).pipe(
    Atom.withEquality<EnvironmentBotsSnapshot>(
      (a, b) => a.bots === b.bots && a.layout === b.layout,
    ),
    Atom.withLabel(`mobile-new-bot-environment:${environmentId}`),
  ),
);

const NO_GROUPS: BotLayout["groups"] = [];

/** The groups the environment's owner made; none until its layout arrived. */
export function useBotGroups(environmentId: EnvironmentId | null): BotLayout["groups"] {
  return useAtomValue(environmentBotsAtom(environmentId)).layout?.groups ?? NO_GROUPS;
}

/**
 * Creates the bot, then ranks it last in its group. The screen reads the environment's groups
 * through `useBotGroups`, which keeps the lists mounted for the reads made here.
 */
export function useCreateBot(): (request: NewBotRequest) => Promise<NewBotOutcome> {
  const registry = useContext(RegistryContext);
  const messages = useMessages();
  const create = useAtomCommand(botEnvironment.create, { reportFailure: false });
  const setLayout = useAtomCommand(botEnvironment.setLayout, { reportFailure: false });
  const memory = useRef(newBotCreationMemory());
  return (request) =>
    createAndPlaceBot(
      {
        create: async (environmentId, input) => {
          const created = await create({ environmentId, input });
          return created._tag === "Success"
            ? { status: "ok", id: created.value.id }
            : {
                status: "failed",
                message: thrownErrorMessage(squashAtomCommandFailure(created), messages),
              };
        },
        read: (environmentId) => registry.get(environmentBotsAtom(environmentId)),
        saveLayout: async (environmentId, layout) =>
          (await setLayout({ environmentId, input: layout }))._tag === "Success",
      },
      memory.current,
      request,
    );
}
