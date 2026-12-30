import {
  DndContext,
  DragOverlay,
  type DragStartEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { getEventCoordinates } from "@dnd-kit/utilities";
import type { DesignOperation } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import {
  type KeyboardEvent,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { observeResize } from "~/lib/observeResize";

import { heldBy, updateOf } from "../designChanges";
import { elementKind } from "../DesignShapeTools";
import { textOf } from "../designText";
import type { DesignNode, DesignTree } from "../designTree";
import {
  layerRows,
  layerSpotAt,
  type LayerSpot,
  type LayerStep,
  layerStepTo,
  moveLayer,
} from "./layerRows";
import { LAYER_INDENT, LayerIcon, LayerRow, layerStart } from "./LayerRow";
import type { OpenLayers } from "./useOpenLayers";

export interface DesignLayersProps extends OpenLayers {
  readonly tree: DesignTree;
  readonly pageName: string;
  readonly selectedId: string | null;
  readonly canEdit: boolean;
  readonly onSelect: (id: string) => void;
  /** Not `isOnTop`, the change is refused when someone else changed the element meanwhile. */
  readonly onChange: (operations: ReadonlyArray<DesignOperation>, isOnTop: boolean) => void;
}

/** Rows drawn past each edge of what is seen, so scrolling never shows a gap. */
const SPARE = 8;
/** How far beside the list a dragged layer may go and still be put there, in pixels. */
const ASIDE = 60;

interface Drag {
  readonly id: string;
  /** Where the pointer was when it started, in pixels from the first row and from the left edge. */
  readonly from: { readonly x: number; readonly y: number };
  readonly by: { readonly x: number; readonly y: number };
}

const STEPS: Readonly<Record<string, LayerStep>> = {
  ArrowUp: "forward",
  ArrowDown: "backward",
  ArrowRight: "in",
  ArrowLeft: "out",
};

const silent = () => undefined;
/** The list says itself where a layer went, in the user's language. */
const ANNOUNCEMENTS = {
  onDragStart: silent,
  onDragOver: silent,
  onDragEnd: silent,
  onDragCancel: silent,
};

/** What the shown page holds, as a tree: to find, select, arrange, rename, lock and hide. */
export function DesignLayers({
  tree,
  pageName,
  selectedId,
  canEdit,
  open,
  shown,
  onOpen,
  onSelect,
  onChange,
}: DesignLayersProps) {
  const gt = useGT();
  const messages = useMessages();
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const rowHeight = useMediaQuery({ pointer: "coarse" }) ? 40 : 28;
  /** Null while the search is closed. */
  const [query, setQuery] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [active, setActive] = useState<{ readonly id: string; readonly index: number } | null>(
    null,
  );
  const [seen, setSeen] = useState({ first: 0, height: 0, width: 0 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [said, setSaid] = useState("");
  /** Goes up when a key moves something, so its row stays in view. */
  const [steps, setSteps] = useState(0);

  const nameOf = ({ element }: DesignNode): string => {
    const { type, props } = element;
    if (typeof props.name === "string" && props.name !== "") return props.name;
    const text = type === "text" ? textOf(props).trim().split("\n")[0]!.slice(0, 200) : "";
    return text === "" ? messages(elementKind(element).label) : text;
  };
  const isSearch = query !== null && query.trim() !== "";
  const rows = layerRows(tree, open, query ?? "", nameOf);

  // What was just selected is where the keys go on from.
  const [followed, setFollowed] = useState(shown);
  if (followed !== shown) {
    setFollowed(shown);
    setActive(null);
  }
  const foundIndex = rows.findIndex(({ id }) => id === (active?.id ?? selectedId));
  // A row that went away leaves the keys where it was.
  const activeIndex =
    foundIndex === -1 ? Math.min(active?.index ?? 0, rows.length - 1) : foundIndex;
  const activeRow = rows[activeIndex];

  const showRow = (index: number) => {
    const box = list.current;
    if (box === null || index < 0) return;
    const top = index * rowHeight;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + rowHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = top + rowHeight - box.clientHeight;
    }
  };
  const showActive = useEffectEvent((_why: string) => showRow(foundIndex));
  const why = [shown, steps, seen.height > 0, isSearch].join();
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- scrolls to what was selected or moved once its row is on the page
  useLayoutEffect(() => showActive(why), [why]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- measures the list for as long as it is on screen
  useLayoutEffect(() => {
    const box = list.current;
    if (box === null) return;
    return observeResize(box, () => {
      const { clientHeight: height, clientWidth: width } = box;
      setSeen((known) => ({ ...known, height, width }));
    });
  }, []);

  const makeActive = (index: number) => {
    const row = rows[index];
    if (row === undefined) return;
    setActive({ id: row.id, index });
    showRow(index);
  };
  const focusList = () => list.current?.focus({ preventScroll: true });
  const closeSearch = () => {
    setQuery(null);
    setActive(null);
    focusList();
  };

  const labelOf = (id: string) => {
    const node = tree.nodes.get(id);
    return node === undefined ? pageName : nameOf(node);
  };
  const move = (id: string, spot: LayerSpot | null) => {
    const name = labelOf(id);
    const operations = spot === null ? [] : moveLayer(tree, id, spot);
    if (spot === null || operations.length === 0) {
      setSaid(gt`${{ name }} stays where it is.`);
      return;
    }
    onChange(operations, false);
    onSelect(id);
    setSteps((count) => count + 1);
    const others = heldBy(tree, spot.holder)
      .filter((other) => other.id !== id)
      .toReversed();
    const position = others.findIndex((other) => other.id === spot.behind) + 2;
    setSaid(
      gt`${{ name }}: ${{ position: spot.behind === null ? 1 : position }} of ${{ count: others.length + 1 }} in ${{ holder: labelOf(spot.holder) }}.`,
    );
  };

  const spotOf = ({ id, from, by }: Drag) => {
    const row = rows.find((each) => each.id === id);
    const x = from.x + by.x;
    if (!canEdit || row === undefined || x < -ASIDE || x > seen.width + ASIDE) return null;
    const level = row.level + Math.round(by.x / LAYER_INDENT);
    return layerSpotAt(tree, rows, id, (from.y + by.y) / rowHeight, level);
  };
  const spot = drag === null ? null : spotOf(drag);
  const dragged = drag === null ? undefined : tree.nodes.get(drag.id);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );
  const startDrag = ({ active: { id }, activatorEvent }: DragStartEvent) => {
    const box = list.current;
    const at = getEventCoordinates(activatorEvent);
    if (box === null || at === null) return;
    const { left, top } = box.getBoundingClientRect();
    const from = { x: at.x - left, y: at.y - top + box.scrollTop };
    setDrag({ id: String(id), from, by: { x: 0, y: 0 } });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && drag !== null) {
      // It gives up the drag, not the selection.
      event.preventDefault();
      return;
    }
    if (event.key === "Escape" && query !== null) {
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
      return;
    }
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey) return;
    if (event.shiftKey || activeRow === undefined) return;
    const run = keyAction(event);
    if (run === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (drag === null) run();
  };
  const keyAction = ({ key, altKey }: KeyboardEvent): (() => void) | null => {
    const row = activeRow!;
    if (altKey) {
      const step = STEPS[key];
      if (step === undefined || !canEdit) return null;
      return () => move(row.id, isSearch ? null : layerStepTo(tree, row.id, step));
    }
    const page = Math.max(1, Math.floor(seen.height / rowHeight) - 1);
    switch (key) {
      case "ArrowDown":
        return () => makeActive(Math.min(rows.length - 1, activeIndex + 1));
      case "ArrowUp":
        return () => makeActive(Math.max(0, activeIndex - 1));
      case "PageDown":
        return () => makeActive(Math.min(rows.length - 1, activeIndex + page));
      case "PageUp":
        return () => makeActive(Math.max(0, activeIndex - page));
      case "Home":
        return () => makeActive(0);
      case "End":
        return () => makeActive(rows.length - 1);
      case "ArrowRight":
        return () => {
          if (row.isOpen === false) {
            setActive({ id: row.id, index: activeIndex });
            onOpen(row.id, true);
          } else if (row.isOpen === true) makeActive(activeIndex + 1);
        };
      case "ArrowLeft":
        return () => {
          if (row.isOpen === true && !isSearch) {
            setActive({ id: row.id, index: activeIndex });
            onOpen(row.id, false);
          } else {
            makeActive(rows.findIndex(({ id }) => id === row.node.element.parentId));
          }
        };
      case "Enter":
      case " ":
        return () => onSelect(row.id);
      case "F2":
        return canEdit ? () => startRenaming(row.id, activeIndex) : null;
      default:
        return null;
    }
  };
  const startRenaming = (id: string, index: number) => {
    setActive({ id, index });
    setRenaming(id);
  };
  const rename = (id: string, name: string) => {
    const element = tree.nodes.get(id)?.element;
    // Without a name of its own, a layer goes by its text or by what it is.
    if (element !== undefined) onChange([updateOf(element, { name: name || null })], true);
  };

  const first = Math.max(0, seen.first - SPARE);
  const last = seen.first + Math.ceil(seen.height / rowHeight) + SPARE;
  const drawn = rows.flatMap((row, index) =>
    // What the keys act on, and what is dragged, keep their row wherever the list is scrolled.
    (index >= first && index <= last) || index === activeIndex || row.id === drag?.id
      ? [{ row, index }]
      : [],
  );
  const title = gt({ context: "of a drawing" })`Layers`;
  const layersFound = gt`Layers found: ${{ count: rows.filter(({ found }) => found !== null).length }}`;
  return (
    <section
      aria-label={title}
      className="flex min-h-0 flex-auto flex-col border-border border-t py-2"
    >
      <div className="flex h-8 shrink-0 items-center justify-between px-2">
        {query === null ? (
          <>
            <h3 className="ps-2 font-medium text-xs">{title}</h3>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Search the layers`}
              onClick={() => setQuery("")}
            >
              <SearchIcon />
            </Button>
          </>
        ) : (
          <InputGroup>
            <InputGroupInput
              size="compact"
              type="search"
              autoFocus
              aria-label={gt`Search the layers`}
              placeholder={gt`Search the layers`}
              value={query}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setActive({ id: "", index: 0 });
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Escape") {
                  // The list of pages may be a popup, which it would close.
                  event.stopPropagation();
                  event.preventDefault();
                  closeSearch();
                }
                if (event.key === "ArrowDown" || event.key === "Enter") {
                  event.preventDefault();
                  if (rows.length === 0) return;
                  makeActive(
                    Math.max(
                      0,
                      rows.findIndex(({ found }) => found !== null),
                    ),
                  );
                  focusList();
                }
              }}
            />
            <InputGroupAddon align="inline-end">
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Close the search`}
                onClick={closeSearch}
              >
                <XIcon />
              </Button>
            </InputGroupAddon>
          </InputGroup>
        )}
      </div>
      {rows.length > 0 ? null : (
        <p className="px-4 py-2 text-muted-foreground text-xs">
          {isSearch ? gt`No layer has this in its name.` : gt`No layers yet.`}
        </p>
      )}
      <DndContext
        sensors={sensors}
        accessibility={{ announcements: ANNOUNCEMENTS }}
        autoScroll={{ canScroll: (element) => element === list.current }}
        onDragStart={startDrag}
        // How far the list has scrolled meanwhile is in `delta`.
        onDragMove={({ delta }) =>
          setDrag((held) => (held === null ? null : { ...held, by: delta }))
        }
        onDragCancel={() => setDrag(null)}
        onDragEnd={({ delta }) => {
          setDrag(null);
          if (drag !== null) move(drag.id, spotOf({ ...drag, by: delta }));
        }}
      >
        <div
          ref={list}
          role="tree"
          tabIndex={0}
          aria-label={title}
          aria-activedescendant={activeRow === undefined ? undefined : `${listId}-${activeRow.id}`}
          className="group/layers min-h-0 flex-auto touch-manipulation select-none overflow-y-auto overscroll-contain px-2 outline-none"
          hidden={rows.length === 0}
          onKeyDown={onKeyDown}
          onScroll={(event) => {
            const at = Math.floor(event.currentTarget.scrollTop / rowHeight);
            setSeen((known) => (known.first === at ? known : { ...known, first: at }));
          }}
        >
          <div role="none" className="relative" style={{ height: rows.length * rowHeight }}>
            {drawn.map(({ row, index }) => (
              <LayerRow
                key={row.id}
                row={row}
                domId={`${listId}-${row.id}`}
                top={index * rowHeight}
                height={rowHeight}
                isSelected={row.id === selectedId}
                isActive={index === activeIndex}
                isTaking={spot?.holder === row.id}
                isDragged={row.id === drag?.id}
                isSearch={isSearch}
                canEdit={canEdit}
                isRenaming={row.id === renaming}
                onRenaming={(on) => {
                  if (on) startRenaming(row.id, index);
                  else setRenaming((id) => (id === row.id ? null : id));
                }}
                onLeave={focusList}
                onRename={(name) => rename(row.id, name)}
                onSelect={() => {
                  setActive({ id: row.id, index });
                  onSelect(row.id);
                }}
                onOpen={(isOpen) => {
                  setActive({ id: row.id, index });
                  onOpen(row.id, isOpen);
                }}
                onSet={(setting, on) =>
                  onChange([updateOf(row.node.element, { [setting]: on ? true : null })], true)
                }
              />
            ))}
            {spot === null || spot.gap === null ? null : (
              <div
                data-design-layer-spot
                className="pointer-events-none absolute end-0 z-10 flex items-center"
                style={{
                  top: spot.gap * rowHeight - 4,
                  insetInlineStart: layerStart(spot.level),
                }}
              >
                <span className="size-2 rounded-full border-2 border-primary bg-background" />
                <span className="h-0.5 flex-1 bg-primary" />
              </div>
            )}
          </div>
        </div>
        {/* A panel that measures itself would hold what is fixed. */}
        {createPortal(
          <DragOverlay dropAnimation={null}>
            {dragged === undefined ? null : (
              <div className="flex h-7 w-fit max-w-48 translate-x-3 translate-y-3 items-center gap-1.5 rounded-md bg-primary px-2 text-primary-foreground text-xs shadow-lg">
                <LayerIcon element={dragged.element} />
                <span className="truncate">{nameOf(dragged)}</span>
              </div>
            )}
          </DragOverlay>,
          document.body,
        )}
      </DndContext>
      <p role="status" className="sr-only">
        {isSearch ? layersFound : said}
      </p>
    </section>
  );
}
