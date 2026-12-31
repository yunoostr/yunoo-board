import { useDraggable } from "@dnd-kit/core";
import type { DesignElement } from "@yunoo/contracts";
import {
  holdsDesignStates,
  isDesignComponent,
  isDesignCopy,
  readCopyPart,
} from "@yunoo/shared/designCopies";
import { useGT, useMessages } from "gt-react";
import {
  ChevronRightIcon,
  EyeIcon,
  EyeOffIcon,
  LockIcon,
  LockOpenIcon,
  type IconComponent,
} from "~/icons";
import { createElement, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";

import { COMPONENT_COLOR } from "../copies/designCopies";
import { DesignBotMarks } from "../cursor/DesignBots";
import { frameIcon } from "../designPresets";
import { elementKind } from "../DesignShapeTools";
import { useUnsentText } from "../useUnsentText";
import type { LayerRow as Row } from "./layerRows";

/** How much further in each level starts, in pixels. */
export const LAYER_INDENT = 12;
/** Past this level rows start at the same place, or there would be no room for a name. */
const INDENTED_LEVELS = 9;
export const layerStart = (level: number) =>
  4 + (Math.min(level, INDENTED_LEVELS) - 1) * LAYER_INDENT;

const layerIcon = (element: DesignElement): IconComponent =>
  element.type === "frame" ? frameIcon(element) : elementKind(element).icon;

export function LayerRow({
  row,
  domId,
  top,
  height,
  isSelected,
  isActive,
  isTaking,
  isDragged,
  isSearch,
  canEdit: canEditFile,
  isRenaming,
  onRenaming,
  onLeave,
  onRename,
  onSelect,
  onOpen,
  onSet,
}: {
  readonly row: Row;
  readonly domId: string;
  readonly top: number;
  readonly height: number;
  readonly isSelected: boolean;
  /** The row the keys act on. */
  readonly isActive: boolean;
  /** What is dragged would go into this one. */
  readonly isTaking: boolean;
  readonly isDragged: boolean;
  readonly isSearch: boolean;
  readonly canEdit: boolean;
  readonly isRenaming: boolean;
  readonly onRenaming: (isRenaming: boolean) => void;
  /** Gives the keys back to the rows. */
  readonly onLeave: () => void;
  readonly onRename: (name: string) => void;
  readonly onSelect: () => void;
  readonly onOpen: (isOpen: boolean) => void;
  readonly onSet: (setting: "locked" | "hidden", on: boolean) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { id, name, node, found, level, isOpen } = row;
  const { element } = node;
  // The component says what a part of its copy is called, where it is and whether it shows.
  const canEdit = canEditFile && readCopyPart(id) === null;
  const kind = messages(elementKind(element).label);
  const isLocked = element.props.locked === true;
  const isHidden = element.props.hidden === true;
  const { setNodeRef, listeners } = useDraggable({
    id,
    // Found rows leave out what is between them, so there is no telling where one would go.
    disabled: !canEdit || row.isLocked || isSearch || isRenaming,
  });
  const [isUnderPointer, setIsUnderPointer] = useState(false);
  // Both or none, and only where they are of use: with one of them alone, the other would come under
  // the pointer, and on every row they would double what a scroll has to draw.
  const isAtHand = isSelected || isUnderPointer;
  const isMarked = row.isLocked || row.isHidden;
  const hasSwitches = isMarked || (canEdit && (isActive || isAtHand));
  const said = [
    name,
    ...(kind === name ? [] : [kind]),
    ...(row.isLocked ? [gt({ context: "a layer of a drawing" })`locked`] : []),
    ...(row.isHidden ? [gt({ context: "a layer of a drawing" })`hidden`] : []),
  ].join(", ");
  return (
    <div
      ref={setNodeRef}
      id={domId}
      role="treeitem"
      data-design-layer={id}
      aria-label={said}
      aria-describedby={`${domId}-bots`}
      aria-level={level}
      aria-posinset={row.position}
      aria-setsize={row.count}
      aria-expanded={isOpen ?? undefined}
      aria-selected={isSelected}
      aria-keyshortcuts={
        canEdit ? "F2 Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight" : undefined
      }
      style={{ top, height, paddingInlineStart: layerStart(level) }}
      className={cn(
        "absolute inset-x-0 flex items-center gap-1 rounded-md pe-1 text-xs",
        isSelected ? "bg-primary/20" : "hover:bg-accent/50",
        isActive &&
          "group-focus-visible/layers:ring-2 group-focus-visible/layers:ring-ring group-focus-visible/layers:ring-inset",
        isTaking && "ring-2 ring-primary ring-inset",
        isDragged && "opacity-40",
      )}
      onPointerEnter={() => setIsUnderPointer(true)}
      onPointerLeave={() => setIsUnderPointer(false)}
      onClick={onSelect}
    >
      {isOpen === null ? (
        <span className="w-4 shrink-0" />
      ) : (
        // The arrow keys open and close a row: a screen reader hears it from the row itself.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          disabled={isSearch}
          onClick={(event) => {
            event.stopPropagation();
            onOpen(!isOpen);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          className="flex h-full w-4 shrink-0 cursor-pointer items-center justify-center text-muted-foreground outline-none disabled:cursor-default"
        >
          <ChevronRightIcon className={cn("size-3.5", isOpen && "rotate-90")} />
        </button>
      )}
      {isRenaming ? (
        <>
          <LayerIcon element={element} isFaint={row.isHidden} />
          <LayerNameField
            name={typeof element.props.name === "string" ? element.props.name : ""}
            placeholder={name}
            onRename={onRename}
            onDone={() => onRenaming(false)}
            onLeave={onLeave}
          />
        </>
      ) : (
        <div
          {...listeners}
          onDoubleClick={() => {
            if (canEdit) onRenaming(true);
          }}
          className={cn(
            "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5",
            (row.isHidden || (isSearch && found === null)) && "text-muted-foreground",
          )}
        >
          <LayerIcon element={element} isFaint={row.isHidden} />
          <span className={cn("truncate", row.isHidden && "opacity-70")}>
            {found === null ? (
              name
            ) : (
              <>
                {name.slice(0, found[0])}
                <mark className="rounded-xs bg-primary/35 text-foreground">
                  {name.slice(...found)}
                </mark>
                {name.slice(found[1])}
              </>
            )}
          </span>
        </div>
      )}
      <span id={`${domId}-bots`} className="flex shrink-0">
        <DesignBotMarks elementId={id} isOpen={isOpen === true && !isSearch} />
      </span>
      {isRenaming || !hasSwitches ? null : (
        <span
          className={cn(
            "flex shrink-0",
            // The keys start from a row that nothing else sets apart.
            !isMarked && !isAtHand && "w-0 overflow-hidden group-focus-within/layers:w-auto",
          )}
        >
          <RowSwitch
            icon={row.isLocked ? LockIcon : LockOpenIcon}
            label={gt`Lock ${{ name }}`}
            isOn={isLocked}
            isInherited={row.isLocked && !isLocked}
            isActive={isActive}
            isAtHand={isAtHand}
            canEdit={canEdit}
            onChange={(on) => onSet("locked", on)}
          />
          <RowSwitch
            icon={row.isHidden ? EyeOffIcon : EyeIcon}
            label={gt`Hide ${{ name }}`}
            isOn={isHidden}
            isInherited={row.isHidden && !isHidden}
            isActive={isActive}
            isAtHand={isAtHand}
            canEdit={canEdit}
            onChange={(on) => onSet("hidden", on)}
          />
        </span>
      )}
    </div>
  );
}

export function LayerIcon({
  element,
  isFaint = false,
}: {
  readonly element: DesignElement;
  readonly isFaint?: boolean;
}) {
  const isOfComponent =
    isDesignComponent(element) || holdsDesignStates(element) || isDesignCopy(element);
  return createElement(layerIcon(element), {
    ...(isOfComponent && { color: COMPONENT_COLOR }),
    className: cn("size-3.5 shrink-0 opacity-70", isFaint && "opacity-40"),
  });
}

/** The padlock or the eye. Off, it only shows on the row one is at. */
function RowSwitch({
  icon: Icon,
  label,
  isOn,
  isInherited,
  isActive,
  isAtHand,
  canEdit,
  onChange,
}: {
  readonly icon: IconComponent;
  readonly label: string;
  readonly isOn: boolean;
  /** It comes from what holds the layer. */
  readonly isInherited: boolean;
  readonly isActive: boolean;
  /** Selected or under the pointer. */
  readonly isAtHand: boolean;
  readonly canEdit: boolean;
  readonly onChange: (on: boolean) => void;
}) {
  const isShown = isOn || isInherited;
  if (!canEdit && !isShown) return null;
  return (
    <span
      className={cn(
        isInherited && "opacity-50",
        !isShown && !isAtHand && "opacity-0",
        !isShown && isActive && "group-focus-within/layers:opacity-100",
      )}
    >
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={label}
        aria-pressed={isOn}
        disabled={!canEdit}
        // One stop for the keyboard, from the rows to the buttons of the current one.
        tabIndex={isActive ? 0 : -1}
        onClick={(event) => {
          event.stopPropagation();
          onChange(!isOn);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <Icon />
      </Button>
    </span>
  );
}

function LayerNameField({
  name,
  placeholder,
  onRename,
  onDone,
  onLeave,
}: {
  readonly name: string;
  readonly placeholder: string;
  readonly onRename: (name: string) => void;
  readonly onDone: () => void;
  readonly onLeave: () => void;
}) {
  const gt = useGT();
  // Someone else may rename it meanwhile: only what was typed here is sent.
  const [opened] = useState(name);
  const rename = (typed: string) => {
    if (typed.trim() !== opened) onRename(typed.trim());
  };
  const { field } = useUnsentText(rename);
  return (
    <Input
      size="compact"
      autoFocus
      maxLength={200}
      aria-label={gt`Name of the layer`}
      placeholder={placeholder}
      defaultValue={opened}
      onFocus={(event) => event.target.select()}
      onClick={(event) => event.stopPropagation()}
      {...field}
      onBlur={(event) => {
        rename(event.target.value);
        onDone();
      }}
      onKeyDown={(event) => {
        // The rows have keys of their own.
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        if (event.key === "Escape") event.currentTarget.value = opened;
        // The field loses the focus, and that alone sends the name: once.
        onLeave();
      }}
    />
  );
}
