import {
  DndContext,
  type DragEndEvent,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { DesignElement } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { EllipsisIcon, FileIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { cn } from "~/lib/utils";

import { DesignBotMarks } from "./cursor/DesignBots";
import { useUnsentText } from "./useUnsentText";

export interface DesignPageActions {
  readonly onShow: (page: DesignElement) => void;
  readonly onAdd: () => void;
  readonly onRename: (page: DesignElement, name: string) => void;
  readonly onMove: (page: DesignElement, index: number) => void;
  readonly onDelete: (page: DesignElement) => void;
}

/** What a page is called, `null` for the first page of a file, which nobody named. */
export const pageName = (page: DesignElement): string | null =>
  typeof page.props.name === "string" && page.props.name !== "" ? page.props.name : null;

export function DesignPages({
  pages,
  shownId,
  disabled,
  onShow,
  onAdd,
  onRename,
  onMove,
  onDelete,
  layers,
}: DesignPageActions & {
  readonly pages: ReadonlyArray<DesignElement>;
  readonly shownId: string | null;
  readonly disabled: boolean;
  /** What the shown page holds, under the pages. */
  readonly layers: ReactNode;
}) {
  const gt = useGT();
  const [renaming, setRenaming] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const page = pages.find(({ id }) => id === active.id);
    const index = pages.findIndex(({ id }) => id === over?.id);
    if (page !== undefined && index !== -1 && active.id !== over?.id) onMove(page, index);
  };
  return (
    <>
      <section aria-label={gt`Pages`} className="max-h-1/2 shrink-0 overflow-y-auto px-2 py-2">
        <div className="flex h-8 items-center justify-between ps-2">
          <h3 className="font-medium text-xs">
            <T>Pages</T>
          </h3>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            disabled={disabled}
            aria-label={gt`New page`}
            onClick={onAdd}
          >
            <PlusIcon />
          </Button>
        </div>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis, restrictToParentElement]}
          onDragEnd={onDragEnd}
        >
          <SortableContext
            items={pages.map(({ id }) => id)}
            strategy={verticalListSortingStrategy}
            disabled={disabled}
          >
            <ul>
              {pages.map((page, index) => (
                <PageRow
                  key={page.id}
                  page={page}
                  index={index}
                  count={pages.length}
                  shown={page.id === shownId}
                  disabled={disabled}
                  renaming={renaming === page.id}
                  onRenaming={(on) => setRenaming(on ? page.id : null)}
                  onShow={onShow}
                  onRename={onRename}
                  onMove={onMove}
                  onDelete={onDelete}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      </section>
      {layers}
    </>
  );
}

function PageRow({
  page,
  index,
  count,
  shown,
  disabled,
  renaming,
  onRenaming,
  onShow,
  onRename,
  onMove,
  onDelete,
}: Omit<DesignPageActions, "onAdd"> & {
  readonly page: DesignElement;
  readonly index: number;
  readonly count: number;
  readonly shown: boolean;
  readonly disabled: boolean;
  readonly renaming: boolean;
  readonly onRenaming: (on: boolean) => void;
}) {
  const gt = useGT();
  const name = pageName(page) ?? gt`Untitled`;
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id });
  const rename = (next: string) => {
    if (next.trim() !== "" && next.trim() !== name) onRename(page, next.trim());
  };
  const { field, forget } = useUnsentText(rename);
  const finish = (next: string) => {
    forget();
    onRenaming(false);
    rename(next);
  };
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group relative flex h-8 items-center rounded-md pointer-coarse:h-10",
        shown ? "bg-accent" : "hover:bg-accent/50",
        isDragging && "z-10 bg-popover shadow-md",
      )}
    >
      {renaming ? (
        <div className="flex-1 px-1">
          <Input
            size="sm"
            autoFocus
            maxLength={200}
            aria-label={gt`Name of the page`}
            defaultValue={pageName(page) ?? ""}
            onFocus={(event) => event.target.select()}
            {...field}
            onBlur={(event) => finish(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") finish(event.currentTarget.value);
              if (event.key !== "Escape") return;
              // Leaves the name as it is, and the list of pages open.
              event.stopPropagation();
              event.preventDefault();
              forget();
              onRenaming(false);
            }}
          />
        </div>
      ) : (
        <>
          <button
            type="button"
            {...(disabled ? {} : listeners)}
            aria-current={shown ? "page" : undefined}
            onClick={() => onShow(page)}
            onDoubleClick={() => {
              if (!disabled) onRenaming(true);
            }}
            className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-start text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{name}</span>
            <DesignBotMarks elementId={page.id} />
          </button>
          {disabled ? null : (
            <span className="me-1 flex opacity-0 focus-within:opacity-100 group-hover:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100">
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Actions for ${{ name }}`}
                    />
                  }
                >
                  <EllipsisIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem onClick={() => onRenaming(true)}>
                    <T>Rename</T>
                  </MenuItem>
                  <MenuItem disabled={index === 0} onClick={() => onMove(page, index - 1)}>
                    <T>Move up</T>
                  </MenuItem>
                  <MenuItem disabled={index === count - 1} onClick={() => onMove(page, index + 1)}>
                    <T>Move down</T>
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    variant="destructive"
                    disabled={count === 1}
                    onClick={() => onDelete(page)}
                  >
                    <T>Delete…</T>
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </span>
          )}
        </>
      )}
    </li>
  );
}
