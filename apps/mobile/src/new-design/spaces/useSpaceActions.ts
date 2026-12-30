import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import { isLostTransportCause } from "@yunoo/client-runtime/rpc";
import {
  type ListedSpace,
  sameSpace,
  spaceRefOf,
  spaceRefOfBot,
  type SpaceView,
} from "@yunoo/client-runtime/state/open-space";
import type { AtomCommandResult } from "@yunoo/client-runtime/state/runtime";
import { newPartOfSpace } from "@yunoo/client-runtime/state/shared-spaces";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { UNSENT_SPACE_ID } from "@yunoo/client-runtime/state/spaces";
import {
  type BotId,
  type EnvironmentId,
  SpaceNotFoundError,
  SpaceRejectedError,
  SPACES_MAX,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useConjunction } from "../../features/automations/automationText";
import { useKnownBots } from "../../state/bot-directory";
import { ENVIRONMENT_REQUEST_INTERRUPTED } from "../../state/query";
import {
  readSpaceView,
  spaceEnvironment,
  useEditableSpaceMachines,
  useIsSpaceAway,
  useSpaceView,
} from "../../state/spaces";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { movedSpaceIds } from "./spaces.logic";
import { showSpaceNotice } from "./space-notice";

const isSpaceNotFoundError = Schema.is(SpaceNotFoundError);
const isSpaceRejectedError = Schema.is(SpaceRejectedError);

/** Says why a change to the spaces did not go through; true when it did. */
export function useSpaceOutcome() {
  const gt = useGT();
  const m = useMessages();
  return <A, E>(result: AtomCommandResult<A, E>, failed: string): boolean => {
    if (result._tag === "Success") return true;
    const error = Cause.squash(result.cause);
    Dialog.alert(
      failed,
      isSpaceNotFoundError(error)
        ? gt`This space no longer exists.`
        : isSpaceRejectedError(error) && error.reason === "too-many"
          ? gt`A server holds ${{ count: SPACES_MAX }} spaces at most.`
          : isSpaceRejectedError(error) && error.reason === "image-unreadable"
            ? gt`This image can't be opened. Try a PNG, a JPEG or a WebP.`
            : isSpaceRejectedError(error) && error.reason === "image-too-large"
              ? gt`This image is too large.`
              : // The server may have applied it: only its list tells, once it is back.
                isLostTransportCause(result.cause)
                ? m(ENVIRONMENT_REQUEST_INTERRUPTED)
                : (errorDisplayMessage(error, m) ?? gt`Check the connection and try again.`),
    );
    return false;
  };
}

/** Puts bots of one machine in a space, which that machine starts holding when it does not yet. */
export function useAddBotsToSpace() {
  const create = useAtomCommand(spaceEnvironment.create, { reportFailure: false });
  const update = useAtomCommand(spaceEnvironment.update, { reportFailure: false });
  return (space: ListedSpace, environmentId: EnvironmentId, addBots: ReadonlyArray<BotId>) =>
    space.parts.includes(environmentId)
      ? update({ environmentId, input: { id: space.id, addBots } })
      : create({ environmentId, input: newPartOfSpace(space, addBots) });
}

/** The spaces a bot can go in, whichever machine they are on. */
const openToBots = (view: SpaceView) =>
  view.spaces.filter((space) => space.id !== UNSENT_SPACE_ID && space.isLeaving === undefined);

/**
 * The spaces a bot can go in, and the move, which offers to be taken back. Null while there is no
 * other space, or while this phone may not change those of its machine.
 */
export function useBotSpaceMoves(environmentId: EnvironmentId, bot: Pick<ShownBot, "id" | "name">) {
  const gt = useGT();
  const view = useSpaceView();
  const editable = useEditableSpaceMachines();
  const succeeded = useSpaceOutcome();
  const addBots = useAddBotsToSpace();
  const spaces = openToBots(view);
  if (spaces.length < 2 || !editable.includes(environmentId)) return null;
  return {
    spaces,
    current: spaceRefOfBot(view, environmentId, bot.id),
    moveTo: async (to: ListedSpace) => {
      const now = readSpaceView();
      const ref = spaceRefOfBot(now, environmentId, bot.id);
      const from = openToBots(now).find((space) => sameSpace(spaceRefOf(space), ref));
      if (from === undefined || from.id === to.id) return;
      const move = async (space: ListedSpace) =>
        succeeded(
          await addBots(space, environmentId, [bot.id]),
          gt`Could not move ${{ bot: bot.name }}`,
        );
      if (!(await move(to))) return;
      showSpaceNotice({
        message: gt`${{ bot: bot.name }} is now in ${{ space: to.name }}`,
        description: gt`Its threads and automations went along.`,
        // The server kept its group and its place there, so it finds both again.
        undo: () => void move(from),
      });
    },
  };
}

/** Moves a space among those of its first machine, and deletes one once the person agreed. */
export function useSpaceOrder() {
  const gt = useGT();
  const conjunction = useConjunction();
  const succeeded = useSpaceOutcome();
  const { entries } = useKnownBots();
  const isAway = useIsSpaceAway();
  const machineLabels = useSavedEnvironmentLabels();
  const editable = useEditableSpaceMachines();
  const reorder = useAtomCommand(spaceEnvironment.reorder, { reportFailure: false });
  const remove = useAtomCommand(spaceEnvironment.remove, { reportFailure: false });
  const names = (bots: typeof entries) => conjunction(bots.map(({ bot }) => bot.name));

  return {
    canMove: (space: ListedSpace, by: -1 | 1) =>
      editable.includes(space.environmentId) &&
      movedSpaceIds(readSpaceView().spaces, space, by) !== null,
    move: async (space: ListedSpace, by: -1 | 1) => {
      const ids = movedSpaceIds(readSpaceView().spaces, space, by);
      if (ids === null) return;
      succeeded(
        await reorder({ environmentId: space.environmentId, input: { ids } }),
        gt`Could not move ${{ space: space.name }}`,
      );
    },
    /** `onDeleted` runs once the space is gone. */
    remove: (space: ListedSpace, onDeleted?: () => void) => {
      // One machine is enough: the others that hold it follow, now or once they are back.
      const environmentId = space.parts.find((part) => editable.includes(part));
      if (environmentId === undefined) return;
      const view = readSpaceView();
      const back = view.servers.get(environmentId)?.spaces.find((entry) => entry.isDefault)?.name;
      if (back === undefined) return;
      const shared = space.parts.length > 1;
      const bots = entries.filter((entry) =>
        sameSpace(spaceRefOfBot(view, entry.environmentId, entry.bot.id), spaceRefOf(space)),
      );
      const going = names(bots);
      const deleteNow = async () => {
        const result = await remove({
          environmentId,
          input: { id: space.id, ...(shared ? { after: space.updatedAt } : {}) },
        });
        if (!succeeded(result, gt`Could not delete ${{ space: space.name }}`)) return;
        if (result._tag !== "Success") return;
        onDeleted?.();
        const { movedBots } = result.value;
        // The machines that are away still hold it, and its bots there.
        const away = space.parts.filter((part) => isAway({ parts: [part] }));
        const returned = bots.filter((entry) =>
          entry.environmentId === environmentId
            ? movedBots.includes(entry.bot.id)
            : !away.includes(entry.environmentId),
        );
        const servers = conjunction(away.map((part) => machineLabels.get(part) ?? part));
        const description = [
          ...(returned.length === 0
            ? []
            : [
                shared
                  ? gt`Back in the first space of their machine: ${{ bots: names(returned) }}.`
                  : gt`Back in ${{ space: back }}: ${{ bots: names(returned) }}.`,
              ]),
          ...(away.length === 0 ? [] : [gt`It stays in gray until the return of ${{ servers }}.`]),
        ].join(" ");
        showSpaceNotice({
          message: gt`${{ space: space.name }} is deleted`,
          ...(description === "" ? {} : { description }),
        });
      };
      Dialog.confirm({
        title: gt`Delete ${{ space: space.name }}?`,
        message:
          bots.length === 0
            ? gt`It has no bot. Its threads go back to ${{ space: back }}.`
            : shared
              ? gt`${{ bots: going }}: back to the first space of their machine, with their threads and automations. Nothing is lost.`
              : gt`${{ bots: going }}: back to ${{ space: back }}, with their threads and automations. Nothing is lost.`,
        confirmText: gt`Delete the space`,
        destructive: true,
        onConfirm: () => void deleteNow(),
      });
    },
  };
}
