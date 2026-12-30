import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import {
  isInOpenSpace,
  type ListedSpace,
  sameSpace,
  spaceKey,
  spaceRefOf,
  spaceRefOfBot,
  type SpaceView,
} from "@yunoo/client-runtime/state/open-space";
import { settlePromise } from "@yunoo/client-runtime/state/runtime";
import type { ContextMenuSource } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react";
import { CheckIcon, LayersIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { useSidebarBots } from "~/state/bots";
import { useEnvironments } from "~/state/environments";
import {
  useEditableSpaceServers,
  useIsSpaceAway,
  useSpaceView,
  useWaitingBySpace,
} from "~/state/spaces";
import { BrandMark } from "../../bots/BrandMark";
import { Menu, MenuPopup, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { useSidebarMobile } from "../../ui/sidebar";
import { SpaceIcon } from "./SpaceIcon";
import { useSpaceFormStore } from "./spaceFormStore";
import { useSpaceOrder } from "./useSpaceActions";
import { useSpaceNavigation } from "./useSpaceNavigation";

const ROW =
  "flex w-full cursor-pointer items-center rounded-lg text-nd-body outline-none select-none data-highlighted:bg-nd-control data-highlighted:text-nd-text";
const PLAIN_ROW = cn(ROW, "h-8 gap-4 ps-3.5 pe-2.5 text-nd-text-muted [&>svg]:size-4");

/** What the right-click menu of a space was opened on, until the list has closed. */
interface MenuRequest {
  readonly space: ListedSpace;
  readonly position: { readonly x: number; readonly y: number };
  readonly source: ContextMenuSource;
}

/** The menu of one space: its form, its place among the others, and its end. */
function useSpaceMenu() {
  const gt = useGT();
  const show = useSpaceFormStore((state) => state.show);
  const order = useSpaceOrder();
  return async ({ space, position, source }: MenuRequest) => {
    const api = readLocalApi();
    if (!api) return;
    const clicked = await settlePromise(() =>
      api.contextMenu.show(
        [
          { id: "edit", label: gt({ context: "opens the form of a space" })`Edit`, icon: "pencil" },
          {
            id: "up",
            label: gt`Move up`,
            icon: "arrow-up",
            disabled: !order.canMove(space, -1),
          },
          {
            id: "down",
            label: gt`Move down`,
            icon: "arrow-down",
            disabled: !order.canMove(space, 1),
          },
          ...(space.isDefault
            ? []
            : [
                {
                  id: "delete",
                  label: gt({ context: "deletes a space" })`Delete`,
                  icon: "trash",
                  destructive: true,
                  separatorBefore: true,
                },
              ]),
        ],
        position,
        source,
      ),
    );
    if (clicked._tag === "Failure") return;
    switch (clicked.value) {
      case "edit":
        return show({ kind: "edit", space: spaceRefOf(space) });
      case "up":
        return order.move(space, -1);
      case "down":
        return order.move(space, 1);
      case "delete":
        return order.remove(space);
    }
  };
}

/** How many bots each space has; undefined while its server has not said. */
function useBotCount(view: SpaceView) {
  const { entries, waiting, notes } = useSidebarBots();
  return (space: ListedSpace) => {
    const count = entries.filter((entry) =>
      sameSpace(spaceRefOfBot(view, entry.environmentId, entry.bot.id), spaceRefOf(space)),
    ).length;
    const unknown = [...waiting, ...notes].some(({ key }) =>
      space.parts.some((part) => part === key),
    );
    return count === 0 && unknown ? undefined : count;
  };
}

function SpaceRow({
  space,
  current,
  detail,
  waiting,
  away,
  editable,
  onEnter,
  onEdit,
  onMenu,
}: {
  readonly space: ListedSpace;
  readonly current: boolean;
  readonly detail: string;
  readonly waiting: number;
  /** No server that holds it is connected. */
  readonly away: boolean;
  readonly editable: boolean;
  readonly onEnter: () => void;
  readonly onEdit: () => void;
  readonly onMenu: (request: MenuRequest) => void;
}) {
  const gt = useGT();
  return (
    <div className="group/space relative">
      <MenuPrimitive.Item
        role="menuitemradio"
        aria-checked={current}
        aria-keyshortcuts={editable ? "Shift+F10" : undefined}
        aria-label={[
          space.name,
          ...(detail === "" ? [] : [detail]),
          ...(waiting === 0 ? [] : [gt`${{ count: waiting }} waiting for you`]),
        ].join(", ")}
        data-testid={`space-${space.id}`}
        onClick={onEnter}
        onKeyDown={editable ? openContextMenuFromKeyboard : undefined}
        onContextMenu={(event) => {
          event.preventDefault();
          if (!editable) return;
          onMenu({
            space,
            position: { x: event.clientX, y: event.clientY },
            source: contextMenuSourceOf(event),
          });
        }}
        className={cn(
          ROW,
          "h-11.5 gap-2.5 ps-2 pe-3 text-nd-text",
          current && "bg-nd-control",
          away && "[&>*]:opacity-50 [&>*]:grayscale",
        )}
      >
        <SpaceIcon space={space} size={28} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate leading-4.5 font-medium">{space.name}</span>
          {detail === "" ? null : (
            <span className="truncate text-xs text-nd-text-muted">{detail}</span>
          )}
        </span>
        {/* The pencil lies over this gap: a button cannot be inside the row. */}
        {editable ? <span aria-hidden className="w-6 shrink-0" /> : null}
        {current ? (
          <CheckIcon className="size-4 shrink-0" />
        ) : waiting > 0 ? (
          <span
            data-testid={`space-waiting-${space.id}`}
            className="h-3.5 min-w-3.5 shrink-0 rounded-full bg-nd-badge px-1 text-center text-3xs leading-3.5 font-bold text-nd-badge-text tabular-nums"
          >
            {waiting > 99 ? "99+" : waiting}
          </span>
        ) : null}
      </MenuPrimitive.Item>
      {editable ? (
        // For the mouse. From the keyboard, Shift+F10 on the row opens the same and more.
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              data-testid={`space-edit-${space.id}`}
              onClick={onEdit}
              className={cn(
                "absolute top-1/2 grid size-6 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-nd-text-faint opacity-0 group-hover/space:opacity-100 hover:text-nd-text",
                // Beside the check, or the count, however wide it is.
                current ? "right-9" : waiting > 0 ? "right-10" : "right-3",
              )}
            />
          }
          label={gt`Edit ${{ space: space.name }}`}
        >
          <PencilIcon className="size-3.5" />
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
}

/** The space one is in, first in the icon column, and the list to change it. */
export function SpaceSwitcher() {
  const gt = useGT();
  const view = useSpaceView();
  const { enter } = useSpaceNavigation();
  const { environments } = useEnvironments();
  const editableServers = useEditableSpaceServers();
  const isSpaceAway = useIsSpaceAway();
  const countBots = useBotCount(view);
  const waiting = useWaitingBySpace(view);
  const show = useSpaceFormStore((state) => state.show);
  const showMenu = useSpaceMenu();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [open, setOpen] = useState(false);
  const requested = useRef<MenuRequest | null>(null);
  const alone = view.spaces.length < 2;
  const all = !alone && view.open === null;
  const severalServers = view.servers.size > 1;
  const everything = gt({ context: "every space at once, a choice among the spaces" })`All`;
  const name = alone ? gt`Your spaces` : (view.open?.name ?? everything);

  const leave = (then: () => void) => {
    setOpen(false);
    if (isMobile) setOpenMobile(false);
    then();
  };
  const detailOf = (space: ListedSpace) => {
    const count = countBots(space);
    const servers = environments.flatMap((entry) =>
      space.parts.includes(entry.environmentId) ? [entry.label] : [],
    );
    const isNamed = servers.length === 1 && servers[0] === space.name;
    return [
      ...(count === undefined
        ? []
        : [
            count === 0
              ? gt`No bots`
              : gt`${plural({ count }, { one: part`${{ count }} bot`, other: part`${{ count }} bots` })}`,
          ]),
      ...(isSpaceAway(space) ? [gt`Disconnected`] : []),
      ...(severalServers && !isNamed ? servers : []),
    ].join(" · ");
  };

  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => {
        // After the list gave the focus back, or the new menu would lose it and close.
        const request = requested.current;
        if (isOpen || request === null) return;
        requested.current = null;
        void showMenu(request);
      }}
    >
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            data-testid="space-switcher"
            aria-label={alone ? name : gt`Space: ${{ space: name }}. Change space`}
            render={
              // The line around the open icon is its border, one pixel away from the picture.
              <button
                type="button"
                className="-m-0.5 grid size-10 shrink-0 cursor-pointer place-items-center rounded-nd-panel border border-transparent outline-none hover:border-nd-line-selected focus-visible:border-nd-text data-popup-open:border-nd-text-muted"
              />
            }
          />
        }
        label={name}
        side="right"
      >
        {view.open === null ? (
          <span className="grid size-9 place-items-center rounded-nd-item border border-nd-line bg-nd-raised text-nd-text [&>svg]:size-4.5">
            {all ? <LayersIcon /> : <BrandMark size={22} />}
          </span>
        ) : (
          <span className={cn(isSpaceAway(view.open) && "opacity-50 grayscale")}>
            <SpaceIcon space={view.open} size={36} />
          </span>
        )}
      </SharedTooltipTrigger>
      <MenuPopup
        side="right"
        align="start"
        sideOffset={6}
        aria-label={gt({ context: "sets of bots" })`Spaces`}
        className="w-66"
      >
        <div className="p-0.5">
          {view.spaces.map((space) => {
            const current = alone || (view.open !== null && isInOpenSpace(view, spaceRefOf(space)));
            return (
              <SpaceRow
                key={spaceKey(spaceRefOf(space))}
                space={space}
                current={current}
                detail={detailOf(space)}
                waiting={current ? 0 : (waiting.get(spaceKey(spaceRefOf(space))) ?? 0)}
                away={isSpaceAway(space)}
                editable={space.parts.some((part) => editableServers.includes(part))}
                onEnter={() =>
                  leave(() => {
                    if (!alone && !sameSpace(spaceRefOf(space), view.open && spaceRefOf(view.open)))
                      enter(spaceRefOf(space));
                  })
                }
                onEdit={() => leave(() => show({ kind: "edit", space: spaceRefOf(space) }))}
                onMenu={(request) => {
                  requested.current = request;
                  setOpen(false);
                }}
              />
            );
          })}
          {alone && editableServers.length === 0 ? null : <MenuSeparator className="my-1.5" />}
          {alone ? null : (
            <MenuPrimitive.Item
              role="menuitemradio"
              aria-checked={all}
              data-testid="space-all"
              className={cn(PLAIN_ROW, all && "bg-nd-control text-nd-text")}
              onClick={() => leave(() => enter(null))}
            >
              <LayersIcon />
              {everything}
            </MenuPrimitive.Item>
          )}
          {editableServers.length === 0 ? null : (
            <MenuPrimitive.Item
              data-testid="space-new"
              className={PLAIN_ROW}
              onClick={() => leave(() => show({ kind: "new" }))}
            >
              <PlusIcon />
              {gt({ context: "makes a space, a set of bots" })`New space`}
            </MenuPrimitive.Item>
          )}
        </div>
      </MenuPopup>
    </Menu>
  );
}
