import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  type ListedSpace,
  sameSpace,
  spaceRefOf,
  spaceRefOfBot,
} from "@yunoo/client-runtime/state/open-space";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { newPartOfSpace } from "@yunoo/client-runtime/state/shared-spaces";
import { UNSENT_SPACE_ID } from "@yunoo/client-runtime/state/spaces";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import {
  type BotId,
  type ContextMenuItem,
  type EnvironmentId,
  SpaceNotFoundError,
  SpaceRejectedError,
  SPACES_MAX,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { readLocalApi } from "~/localApi";
import { useSidebarBots } from "~/state/bots";
import { useEnvironments } from "~/state/environments";
import {
  readSpaceView,
  spaceEnvironment,
  useEditableSpaceServers,
  useIsSpaceAway,
} from "~/state/spaces";
import { useAtomCommand } from "~/state/use-atom-command";
import { toastManager } from "../../ui/toast";
import { useSpaceFormStore } from "./spaceFormStore";

const SPACE_ITEM = "space:";
const NEW_SPACE_ITEM = "new-space";

const isSpaceNotFound = Schema.is(SpaceNotFoundError);
const isSpaceRejected = Schema.is(SpaceRejectedError);

/** Says why a change to the spaces did not go through; true when it did. */
export function useSpaceOutcome() {
  const gt = useGT();
  const m = useMessages();
  return <A, E>(result: AtomCommandResult<A, E>, failed: string): boolean => {
    if (result._tag === "Success") return true;
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: failed,
      description: isSpaceNotFound(error)
        ? gt`This space no longer exists.`
        : isSpaceRejected(error) && error.reason === "too-many"
          ? gt`A server holds ${{ count: SPACES_MAX }} spaces at most.`
          : isSpaceRejected(error) && error.reason === "image-too-large"
            ? gt`This image is too large.`
            : isSpaceRejected(error) && error.reason === "image-unreadable"
              ? gt`This image can't be opened. Try a PNG, a JPEG or a WebP.`
              : (thrownErrorMessage(error, m) ?? gt`unknown error`),
    });
    return false;
  };
}

/** Puts bots of one server in a space, which that server starts holding when it does not yet. */
export function useAddBotsToSpace() {
  const create = useAtomCommand(spaceEnvironment.create, { reportFailure: false });
  const update = useAtomCommand(spaceEnvironment.update, { reportFailure: false });
  return (space: ListedSpace, environmentId: EnvironmentId, addBots: ReadonlyArray<BotId>) =>
    space.parts.includes(environmentId)
      ? update({ environmentId, input: { id: space.id, addBots } })
      : create({ environmentId, input: newPartOfSpace(space, addBots) });
}

/** The spaces a bot can go to, whichever server they are on. */
const openToBots = () =>
  readSpaceView().spaces.filter(
    (space) => space.id !== UNSENT_SPACE_ID && space.isLeaving === undefined,
  );

/** Moves a bot to another space, and offers to take it back. */
function useMoveBotToSpace() {
  const gt = useGT();
  const succeeded = useSpaceOutcome();
  const addBots = useAddBotsToSpace();
  return async (
    environmentId: EnvironmentId,
    bot: Pick<ShownBot, "id" | "name">,
    to: ListedSpace,
  ) => {
    const ref = spaceRefOfBot(readSpaceView(), environmentId, bot.id);
    const from = openToBots().find((space) => sameSpace(spaceRefOf(space), ref));
    if (from === undefined || from.id === to.id) return;
    const move = async (space: ListedSpace) =>
      succeeded(
        await addBots(space, environmentId, [bot.id]),
        gt`Could not move ${{ bot: bot.name }}`,
      );
    if (!(await move(to))) return;
    const id = toastManager.add({
      type: "success",
      title: gt`${{ bot: bot.name }} is now in ${{ space: to.name }}`,
      description: gt`Its threads and automations went along.`,
      actionProps: {
        children: gt({ context: "button, takes back the move that was just made" })`Undo`,
        // The server kept its group and its place there, so it finds both again.
        onClick: () => {
          toastManager.close(id);
          void move(from);
        },
      },
    });
  };
}

/** "Change space" in a bot's menu: every space, then a new one. */
export function useChangeSpaceItem() {
  const gt = useGT();
  const moveBot = useMoveBotToSpace();
  const show = useSpaceFormStore((state) => state.show);
  return {
    item: (environmentId: ListedSpace["environmentId"], botId: string): ContextMenuItem<string> => {
      const current = spaceRefOfBot(readSpaceView(), environmentId, botId);
      return {
        id: "change-space",
        label: gt({ context: "moves a bot to another space, a set of bots" })`Change space`,
        icon: "arrow-right-left",
        children: [
          ...openToBots().map((space) => ({
            id: `${SPACE_ITEM}${space.id}`,
            label: space.name,
            checked: sameSpace(spaceRefOf(space), current),
          })),
          {
            id: NEW_SPACE_ITEM,
            label: gt({ context: "makes a space, a set of bots" })`New space…`,
            separatorBefore: true,
          },
        ],
      };
    },
    /** Whether `choice` was one of the item's, which is then done. */
    choose: (
      environmentId: ListedSpace["environmentId"],
      bot: Pick<ShownBot, "id" | "name">,
      choice: string,
    ): boolean => {
      if (choice === NEW_SPACE_ITEM) {
        show({ kind: "new", bot: { environmentId, id: bot.id } });
        return true;
      }
      if (!choice.startsWith(SPACE_ITEM)) return false;
      const id = choice.slice(SPACE_ITEM.length);
      const to = openToBots().find((space) => space.id === id);
      if (to !== undefined) void moveBot(environmentId, bot, to);
      return true;
    },
  };
}

/** Moves a space among those of its first server, and deletes one once the person agreed. */
export function useSpaceOrder() {
  const gt = useGT();
  const locale = useFormattingLocale();
  const succeeded = useSpaceOutcome();
  const { entries } = useSidebarBots();
  const editable = useEditableSpaceServers();
  const isAway = useIsSpaceAway();
  const { environments } = useEnvironments();
  const reorder = useAtomCommand(spaceEnvironment.reorder, { reportFailure: false });
  const remove = useAtomCommand(spaceEnvironment.remove, { reportFailure: false });

  const names = (bots: typeof entries) =>
    new Intl.ListFormat(locale).format(bots.map((entry) => entry.bot.name));

  /** The ids of the server's spaces once `space` goes one place up or down; null past the end. */
  const moved = (space: ListedSpace, by: -1 | 1) => {
    const ids = readSpaceView()
      .spaces.filter((entry) => entry.environmentId === space.environmentId)
      .map((entry) => entry.id);
    const from = ids.indexOf(space.id);
    if (from === -1 || ids[from + by] === undefined) return null;
    return ids.with(from, ids[from + by]!).with(from + by, space.id);
  };

  return {
    canMove: (space: ListedSpace, by: -1 | 1) =>
      editable.includes(space.environmentId) && moved(space, by) !== null,
    move: async (space: ListedSpace, by: -1 | 1) => {
      const ids = moved(space, by);
      if (ids === null) return;
      const { environmentId } = space;
      succeeded(
        await reorder({ environmentId, input: { ids } }),
        gt`Could not move ${{ space: space.name }}`,
      );
    },
    remove: async (space: ListedSpace) => {
      // One server is enough: the others that hold it follow, now or once they are back.
      const environmentId = space.parts.find((part) => editable.includes(part));
      if (environmentId === undefined) return;
      const view = readSpaceView();
      const back = view.servers.get(environmentId)?.spaces.find((entry) => entry.isDefault);
      if (back === undefined) return;
      const shared = space.parts.length > 1;
      const bots = entries.filter((entry) =>
        sameSpace(spaceRefOfBot(view, entry.environmentId, entry.bot.id), spaceRefOf(space)),
      );
      const going = names(bots);
      const agreed = await readLocalApi()?.dialogs.confirm(
        [
          gt`Delete ${{ space: space.name }}?`,
          bots.length === 0
            ? gt`It has no bot. Its threads go back to ${{ space: back.name }}.`
            : shared
              ? gt`${{ bots: going }}: back to the first space of their machine, with their threads and automations. Nothing is lost.`
              : gt`${{ bots: going }}: back to ${{ space: back.name }}, with their threads and automations. Nothing is lost.`,
        ].join("\n"),
        { variant: "destructive", confirmLabel: gt`Delete the space` },
      );
      if (agreed !== true) return;
      const result = await remove({
        environmentId,
        input: { id: space.id, ...(shared ? { after: space.updatedAt } : {}) },
      });
      if (!succeeded(result, gt`Could not delete ${{ space: space.name }}`)) return;
      if (result._tag !== "Success") return;
      const { movedBots } = result.value;
      // The servers that are away still hold it, and its bots there.
      const away = space.parts.filter((part) => isAway({ parts: [part] }));
      const returned = bots.filter((entry) =>
        entry.environmentId === environmentId
          ? movedBots.includes(entry.bot.id)
          : !away.includes(entry.environmentId),
      );
      const servers = new Intl.ListFormat(locale).format(
        environments.flatMap((entry) => (away.includes(entry.environmentId) ? [entry.label] : [])),
      );
      const description = [
        ...(returned.length === 0
          ? []
          : [
              shared
                ? gt`Back in the first space of their machine: ${{ bots: names(returned) }}.`
                : gt`Back in ${{ space: back.name }}: ${{ bots: names(returned) }}.`,
            ]),
        ...(away.length === 0 ? [] : [gt`It stays in gray until the return of ${{ servers }}.`]),
      ].join(" ");
      toastManager.add({
        type: "success",
        title: gt`${{ space: space.name }} is deleted`,
        ...(description === "" ? {} : { description }),
      });
    },
  };
}
