import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import { isLostTransportCause } from "@yunoo/client-runtime/rpc";
import {
  type ListedSpace,
  sameSpace,
  type SpaceRef,
  spaceRefOf,
  spaceRefOfBot,
} from "@yunoo/client-runtime/state/open-space";
import type { AtomCommandResult } from "@yunoo/client-runtime/state/runtime";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { spaceOfBot } from "@yunoo/client-runtime/state/spaces";
import {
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
import { useEnvironmentBots } from "../../state/bot-directory";
import { ENVIRONMENT_REQUEST_INTERRUPTED } from "../../state/query";
import {
  readSpaceView,
  spaceEnvironment,
  useEditableSpaceMachines,
  useSpaceView,
} from "../../state/spaces";
import { useAtomCommand } from "../../state/use-atom-command";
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

/**
 * The spaces a bot can go in, and the move, which offers to be taken back. Null while there is no
 * other space on its machine, or while this phone may not change them.
 */
export function useBotSpaceMoves(environmentId: EnvironmentId, bot: Pick<ShownBot, "id" | "name">) {
  const gt = useGT();
  const view = useSpaceView();
  const editable = useEditableSpaceMachines();
  const succeeded = useSpaceOutcome();
  const update = useAtomCommand(spaceEnvironment.update, { reportFailure: false });
  const server = view.servers.get(environmentId);
  if (server === undefined || server.spaces.length < 2 || !editable.includes(environmentId)) {
    return null;
  }
  return {
    spaces: view.spaces.filter((space) => space.environmentId === environmentId),
    current: spaceOfBot(server, bot.id),
    moveTo: async (to: ListedSpace) => {
      const from = spaceRefOfBot(readSpaceView(), environmentId, bot.id);
      if (from === null || sameSpace(from, spaceRefOf(to))) return;
      const move = async (space: SpaceRef) =>
        succeeded(
          await update({ environmentId, input: { id: space.spaceId, addBots: [bot.id] } }),
          gt`Could not move ${{ bot: bot.name }}`,
        );
      if (!(await move(spaceRefOf(to)))) return;
      showSpaceNotice({
        message: gt`${{ bot: bot.name }} is now in ${{ space: to.name }}`,
        description: gt`Its threads and automations went along.`,
        // The server kept its group and its place there, so it finds both again.
        undo: () => void move(from),
      });
    },
  };
}

/** Moves a space among those of its machine, and deletes one once the person agreed. */
export function useSpaceOrder(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const conjunction = useConjunction();
  const succeeded = useSpaceOutcome();
  const bots = useEnvironmentBots(environmentId);
  const reorder = useAtomCommand(spaceEnvironment.reorder, { reportFailure: false });
  const remove = useAtomCommand(spaceEnvironment.remove, { reportFailure: false });
  const names = (ids: ReadonlyArray<string>) =>
    conjunction(bots.flatMap((bot) => (ids.includes(bot.id) ? [bot.name] : [])));

  const deleteNow = async (space: ListedSpace, back: string, onDeleted?: () => void) => {
    const result = await remove({
      environmentId: space.environmentId,
      input: { id: space.id },
    });
    if (!succeeded(result, gt`Could not delete ${{ space: space.name }}`)) return;
    if (result._tag !== "Success") return;
    onDeleted?.();
    const { movedBots } = result.value;
    showSpaceNotice({
      message: gt`${{ space: space.name }} is deleted`,
      ...(movedBots.length === 0
        ? {}
        : { description: gt`Back in ${{ space: back }}: ${{ bots: names(movedBots) }}.` }),
    });
  };

  return {
    canMove: (space: ListedSpace, by: -1 | 1) =>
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
      const server = readSpaceView().servers.get(space.environmentId);
      const back = server?.spaces.find((entry) => entry.isDefault)?.name;
      if (server === undefined || back === undefined) return;
      const going = bots.flatMap((bot) =>
        spaceOfBot(server, bot.id) === space.id ? [bot.id] : [],
      );
      Dialog.confirm({
        title: gt`Delete ${{ space: space.name }}?`,
        message:
          going.length === 0
            ? gt`It has no bot. Its threads go back to ${{ space: back }}.`
            : gt`${{ bots: names(going) }}: back to ${{ space: back }}, with their threads and automations. Nothing is lost.`,
        confirmText: gt`Delete the space`,
        destructive: true,
        onConfirm: () => void deleteNow(space, back, onDeleted),
      });
    },
  };
}
