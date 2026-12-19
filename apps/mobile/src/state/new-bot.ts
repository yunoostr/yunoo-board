import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import type { Bot, BotGroupId, BotLayout, BotYunooPicture, EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useContext } from "react";

import { botEnvironment } from "./bots";
import { type BotCreationOption, layoutWithNewBot } from "./new-bot.logic";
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

interface EnvironmentBots {
  readonly bots: ReadonlyArray<Bot>;
  readonly layout: BotLayout | null;
}

const NO_BOTS: EnvironmentBots = { bots: [], layout: null };

const environmentBotsAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get): EnvironmentBots => {
    if (environmentId === null) return NO_BOTS;
    return {
      bots: AsyncResult.getOrElse(get(botEnvironment.list({ environmentId, input: {} })), () => []),
      layout: AsyncResult.getOrElse(
        get(botEnvironment.layout({ environmentId, input: {} })),
        () => null,
      ),
    };
  }).pipe(
    Atom.withEquality<EnvironmentBots>((a, b) => a.bots === b.bots && a.layout === b.layout),
    Atom.withLabel(`mobile-new-bot-environment:${environmentId}`),
  ),
);

const NO_GROUPS: BotLayout["groups"] = [];

/** The groups the environment's owner made; none until its layout arrived. */
export function useBotGroups(environmentId: EnvironmentId | null): BotLayout["groups"] {
  return useAtomValue(environmentBotsAtom(environmentId)).layout?.groups ?? NO_GROUPS;
}

export interface NewBotRequest {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly role: string;
  readonly picture: BotYunooPicture;
  readonly group: { readonly id: BotGroupId; readonly name: string } | null;
}

export type NewBotOutcome =
  | { readonly status: "created" }
  /** The bot exists, but its group was not saved. */
  | { readonly status: "unplaced"; readonly groupName: string }
  | { readonly status: "failed"; readonly message: string | null };

/** Creates the bot, then ranks it last in its group. */
export function useCreateBot(): (request: NewBotRequest) => Promise<NewBotOutcome> {
  const registry = useContext(RegistryContext);
  const messages = useMessages();
  const create = useAtomCommand(botEnvironment.create, { reportFailure: false });
  const setLayout = useAtomCommand(botEnvironment.setLayout, { reportFailure: false });
  return async (request) => {
    const { environmentId, group } = request;
    const created = await create({
      environmentId,
      input: { name: request.name, role: request.role, picture: request.picture },
    });
    if (created._tag !== "Success") {
      return {
        status: "failed",
        message: thrownErrorMessage(squashAtomCommandFailure(created), messages),
      };
    }
    if (group === null) return { status: "created" };
    // Read after the create, so the layout is the one the server holds now.
    const { bots, layout } = registry.get(environmentBotsAtom(environmentId));
    const placed =
      layout === null
        ? null
        : await setLayout({
            environmentId,
            input: layoutWithNewBot(bots, layout, created.value.id, group.id),
          });
    return placed?._tag === "Success"
      ? { status: "created" }
      : { status: "unplaced", groupName: group.name };
  };
}
