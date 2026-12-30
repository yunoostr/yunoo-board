import { designChildren } from "@yunoo/client-runtime/state/design";
import {
  DESIGN_FORMAT,
  type DesignElement,
  DesignElementId,
  type DesignProps,
  type EnvironmentId,
} from "@yunoo/contracts";
import { placeDesignElements } from "@yunoo/shared/designOrder";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  FrameIcon,
  HandIcon,
  MessageSquareTextIcon,
  MousePointer2Icon,
  TypeIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "~/components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import { requestConfirmDialog } from "~/confirmDialog";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { isEditableFocused } from "~/lib/editableFocus";
import { cn, randomUUID } from "~/lib/utils";

import {
  DESIGN_SIZE_CLASS,
  DesignCanvas,
  type DesignCanvasProps,
  type DesignTool,
} from "./DesignCanvas";
import {
  createIn,
  deleteOf,
  FRAME_FILLS,
  makeRoom,
  moveOf,
  retype,
  typedText,
  updateOf,
} from "./designChanges";
import {
  type DesignCameraStore,
  designCamera,
  showDesignPage,
  useShownDesignPage,
} from "./designCameras";
import { FrameFields, type NewDesignFrame, NewFrameChoices } from "./DesignFields";
import { type DesignPageActions, DesignPages, pageName } from "./DesignPages";
import { elementKind, SHAPE_TOOLS, ShapeTools, ToolButton } from "./DesignShapeTools";
import { textOf } from "./designText";
import { DesignLayers } from "./layers/DesignLayers";
import { useOpenLayers } from "./layers/useOpenLayers";
import { type DesignNode, designTree, placeOf } from "./designTree";
import {
  boundsOf,
  type DesignCamera,
  type DesignSize,
  fitted,
  newFramePlace,
  nextZoom,
  revealed,
  touches,
  visibleRect,
  zoomedAt,
} from "./designView";
import { DesignWelcome } from "./DesignWelcome";
import { uprightAround } from "./designGeometry";
import { type DesignInMessages, useDesignInMessages } from "./messages/useDesignInMessages";
import type { useDesignFile } from "./useDesignFile";
import { useDesignFonts } from "./useDesignFonts";

export interface DesignEditorProps {
  readonly environmentId: EnvironmentId;
  /** Names the file on this device, for the page it was last open on. */
  readonly fileKey: string;
  /** Null until the server is known. */
  readonly design: ReturnType<typeof useDesignFile> | null;
  /** This device may look at designs and not change them. */
  readonly readOnly: boolean;
  readonly maximized: boolean;
  /** Absent where the panel already covers the conversation, as on a phone. */
  readonly onToggleMaximized: (() => void) | undefined;
  /** Absent for a server that keeps no versions. With a banner, `design` is one of them. */
  readonly history?:
    | {
        readonly button: ReactNode;
        readonly banner?: ReactNode;
        readonly panel?: ReactNode;
        /** A version is shown, or on its way: nothing begun now could still be sent. */
        readonly isLooking: boolean;
        /** Back to the present drawing. */
        readonly onLeave?: () => void;
      }
    | undefined;
  /** Absent before the server is known. */
  readonly messages?: DesignInMessages;
}

const KEYS: ReadonlyArray<{ tool: DesignTool; key: string; shift?: boolean | undefined }> = [
  { tool: "select", key: "v" },
  { tool: "hand", key: "h" },
  { tool: "frame", key: "f" },
  { tool: "text", key: "t" },
  ...SHAPE_TOOLS.flatMap(({ tool, key, shift }) =>
    key === undefined ? [] : [{ tool, key, shift }],
  ),
];
const MIDDLE = { x: 0, y: 0 };
const NO_ELEMENTS = new Map<string, DesignElement>();

export function DesignEditor({
  environmentId,
  fileKey,
  design,
  readOnly,
  maximized,
  onToggleMaximized,
  history,
  messages,
}: DesignEditorProps) {
  const gt = useGT();
  const canvas = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<DesignSize | null>(null);
  const [tool, setTool] = useState<DesignTool>("select");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const shownPageId = useShownDesignPage(fileKey);

  const file = design?.file ?? null;
  const elements = design?.elements ?? NO_ELEMENTS;
  const pages = designChildren(elements, null);
  const page = pages.find(({ id }) => id === shownPageId) ?? pages[0] ?? null;
  const fonts = useDesignFonts();
  const tree = page === null ? null : designTree(elements, page.id, fonts);
  const top = tree?.top ?? [];
  const extents = top.map(({ extent }) => extent);
  const frameCount = top.filter(({ element }) => element.type === "frame").length;
  const selected = tree?.nodes.get(selectedId ?? "") ?? null;
  const openLayers = useOpenLayers(tree, selected?.element.id ?? null);
  const isNewer = file !== null && file.format > DESIGN_FORMAT;
  const isPast = history?.banner !== undefined;
  const isLooking = history?.isLooking ?? false;
  const canEdit = design !== null && file !== null && !readOnly && !isNewer && !isLooking;
  useDesignInMessages({
    environmentId,
    fileKey,
    messages,
    file,
    elements,
    fonts,
    size,
    selectedId: selected?.element.id ?? null,
    isLooking,
    onLeaveVersion: history?.onLeave,
    onSelect: setSelectedId,
  });
  // Before the file is there, the page it was last open on says where it was looked at.
  const cameraPageId = page?.id ?? shownPageId;
  const camera = cameraPageId === null ? null : designCamera(`${environmentId}:${cameraPageId}`);

  const focusCanvas = () => canvas.current?.focus({ preventScroll: true });
  const chooseTool = (next: DesignTool) => {
    if (next === "select" || next === "hand" || canEdit) setTool(next);
    focusCanvas();
  };
  const move = (next: (view: DesignCamera, size: DesignSize) => DesignCamera) => {
    const view = camera?.get() ?? null;
    if (camera !== null && view !== null && size !== null) camera.set(next(view, size));
  };
  const zoomBy = (by: 1 | -1) => move((view) => zoomedAt(view, nextZoom(view.zoom, by), MIDDLE));
  const zoomTo = (zoom: number) => move((view) => zoomedAt(view, zoom, MIDDLE));
  const showAll = () =>
    move((view, within) => {
      const bounds = boundsOf(extents);
      return bounds === null ? { x: 0, y: 0, zoom: 1 } : fitted(bounds, within);
    });
  const showSelected = () => {
    if (tree === null || selected === null) return;
    const bounds = uprightAround(placeOf(tree, selected));
    move((_, within) => fitted(bounds, within, 4));
  };

  /** A layer's row tells nothing of a view that is elsewhere: this goes there. */
  const selectLayer = (id: string) => {
    setSelectedId(id);
    const node = tree?.nodes.get(id);
    if (tree === null || node === undefined) return;
    const bounds = uprightAround(placeOf(tree, node));
    move((view, within) =>
      touches(visibleRect(view, within), bounds) ? view : revealed(view, bounds, within),
    );
  };

  const frameName = gt`Frame ${{ number: frameCount + 1 }}`;
  const chooseFrame = ({ name, preset, ...wanted }: NewDesignFrame) => {
    if (design === null || tree === null || !canEdit) return;
    const id = DesignElementId.make(randomUUID());
    const rect = newFramePlace(extents, wanted, camera?.get() ?? MIDDLE);
    const props: DesignProps = {
      name: name ?? frameName,
      ...rect,
      fills: FRAME_FILLS,
      ...(preset === undefined ? {} : { preset }),
    };
    design.change(createIn(tree, tree.page, id, "frame", props));
    setSelectedId(id);
    setTool("select");
    move((view, within) => revealed(view, rect, within));
  };
  const changeSelected = (props: DesignProps) => {
    if (selected !== null) design?.change([updateOf(selected.element, props)]);
  };
  const write: DesignCanvasProps["onWrite"] = ({ holder, id, props, revision, text, isKept }) => {
    if (design === null || tree === null || !canEdit) return;
    const isEmpty = text.trim() === "";
    if (id === null) {
      if (isEmpty) return;
      const newId = randomUUID();
      // A frame deleted while the text was typed does not take the text along.
      const into = tree.nodes.has(holder) ? holder : tree.page;
      design.change(createIn(tree, into, newId, "text", typedText(props, text)));
      if (isKept) setSelectedId(newId);
      return;
    }
    const element = tree.nodes.get(id)?.element;
    if (element === undefined || text === textOf(props)) return;
    // Emptied, it goes, unless someone changed it since it was opened.
    const operations = isEmpty ? [deleteOf(element, revision)] : retype(tree, id, props, text);
    if (operations.length > 0) design.change(operations);
  };

  const pageActions: DesignPageActions = {
    onShow: (next) => {
      showDesignPage(fileKey, next.id);
      setSelectedId(null);
    },
    onAdd: () => {
      if (design === null) return;
      const id = DesignElementId.make(randomUUID());
      const { orders, moved } = placeDesignElements(pages, pages.length);
      const props = { name: gt`Page ${{ number: pages.length + 1 }}` };
      design.change([
        ...makeRoom(pages, moved),
        { type: "create", id, parentId: null, order: orders[0]!, elementType: "page", props },
      ]);
      showDesignPage(fileKey, id);
      setSelectedId(null);
    },
    onRename: (renamed, name) => design?.change([updateOf(renamed, { name })]),
    onMove: (moving, index) => {
      const others = pages.filter(({ id }) => id !== moving.id);
      const { orders, moved } = placeDesignElements(others, index);
      design?.change([...makeRoom(others, moved), moveOf(moving, orders[0]!)]);
    },
    onDelete: async (leaving) => {
      if (design === null || file === null) return;
      const held = designChildren(elements, leaving.id);
      const count = held.length;
      const name = pageName(leaving) ?? gt`Untitled`;
      const confirmed = await requestConfirmDialog(
        count === 0
          ? gt`Delete the page “${{ name }}”?`
          : held.some(({ type }) => type !== "frame")
            ? gt`Delete the page “${{ name }}” and everything on it? You cannot undo this yet.`
            : gt`Delete the page “${{ name }}” and ${plural({ count }, { one: "the frame it holds", other: part`the ${{ count }} frames it holds` })}? You cannot undo this yet.`,
        { variant: "destructive", confirmLabel: gt`Delete` },
      );
      if (confirmed !== true) return;
      const { id } = leaving;
      const at = pages.findIndex((each) => each.id === id);
      const neighbour = pages[at + 1] ?? pages[at - 1];
      if (page?.id === id && neighbour !== undefined) showDesignPage(fileKey, neighbour.id);
      // What it held when the question was asked: a change since then keeps the page.
      design.change([deleteOf(leaving, file.revision)]);
    },
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const { target, currentTarget } = event;
    // Popups are portals: React hands over their keys too.
    if (!(target instanceof Node) || !currentTarget.contains(target)) return;
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableFocused(target)) return;
    const run = keyAction(event);
    if (run === null) return;
    event.preventDefault();
    event.stopPropagation();
    run();
  };
  const keyAction = ({ code, key, shiftKey }: KeyboardEvent): (() => void) | null => {
    if (shiftKey && code === "Digit0") return () => zoomTo(1);
    if (shiftKey && code === "Digit1") return showAll;
    if (shiftKey && code === "Digit2") return showSelected;
    if (key === "+" || key === "=") return () => zoomBy(1);
    if (key === "-") return () => zoomBy(-1);
    if (key === "Escape") {
      if (tool !== "select") return () => setTool("select");
      return selected === null ? null : () => setSelectedId(null);
    }
    const found = KEYS.find(
      (each) => each.key === key.toLowerCase() && (each.shift ?? false) === shiftKey,
    );
    return found === undefined ? null : () => chooseTool(found.tool);
  };

  const pagesProps = {
    ...pageActions,
    pages,
    shownId: page?.id ?? null,
    disabled: !canEdit,
    layers:
      tree === null || page === null ? null : (
        <DesignLayers
          key={page.id}
          {...openLayers}
          tree={tree}
          pageName={pageName(page) ?? gt`Untitled`}
          selectedId={selected?.element.id ?? null}
          canEdit={canEdit}
          onSelect={selectLayer}
          onChange={(operations, isOnTop) => {
            if (canEdit) design?.change(operations, isOnTop);
          }}
        />
      ),
  };
  return (
    <div
      data-design-panel
      className="@container/design flex min-h-0 flex-1 flex-col"
      onKeyDown={onKeyDown}
    >
      <header className="flex h-11 shrink-0 items-center gap-1 border-border border-y px-2">
        <Popover>
          <PopoverTrigger
            render={<Button size="sm" variant="ghost" className="min-w-0 shrink" />}
            disabled={page === null}
            aria-label={page === null ? gt`Pages` : undefined}
          >
            {/* Empty while the file loads: the arrow would move once the name is there. */}
            {page === null ? null : (
              <>
                <span className="truncate">{pageName(page) ?? gt`Untitled`}</span>
                <ChevronDownIcon />
              </>
            )}
          </PopoverTrigger>
          <PopoverPopup align="start" padding="none" width="sm">
            <div className="flex max-h-[min(32rem,var(--available-height))] flex-col">
              <DesignPages {...pagesProps} />
            </div>
          </PopoverPopup>
        </Popover>
        <div className="flex-1" />
        <ZoomMenu
          camera={camera}
          hasSelection={selected !== null}
          onZoomBy={zoomBy}
          onZoomTo={zoomTo}
          onShowAll={showAll}
          onShowSelected={showSelected}
          focusAfter={canvas}
        />
        {history?.button}
        {onToggleMaximized === undefined ? null : (
          <Button
            size="sm"
            variant="ghost-muted"
            aria-pressed={!maximized}
            data-pressed={maximized ? undefined : ""}
            aria-label={gt`Conversation`}
            onClick={onToggleMaximized}
          >
            <MessageSquareTextIcon />
            <span className="@max-[26rem]/design:hidden">
              <T>Conversation</T>
            </span>
          </Button>
        )}
      </header>
      <div
        className={cn(
          "flex min-h-0 flex-1",
          history?.panel !== undefined && "flex-col @min-[40rem]/design:flex-row",
        )}
      >
        <aside className="@min-[60rem]/design:flex hidden w-58 shrink-0 flex-col border-border border-e">
          <DesignPages {...pagesProps} />
        </aside>
        <div className="relative min-h-0 min-w-0 flex-1 bg-sidebar-control-surface dark:bg-sidebar/50">
          {history?.banner}
          <DesignCanvas
            key={page?.id ?? "loading"}
            ref={canvas}
            camera={page === null ? null : camera}
            elements={elements}
            tree={tree}
            revision={file?.revision ?? 0}
            selectedId={selected?.element.id ?? null}
            tool={isLooking ? "hand" : tool}
            canEdit={canEdit}
            size={size}
            onResize={setSize}
            onSelect={setSelectedId}
            onChange={(operations) => {
              if (canEdit) design?.change(operations);
            }}
            onDrawn={() => setTool("select")}
            onWrite={write}
            frameName={frameName}
            renderSize={(text) =>
              selected?.element.type !== "frame" ? (
                <span className={DESIGN_SIZE_CLASS}>{text}</span>
              ) : (
                <Popover>
                  <PopoverTrigger
                    render={
                      <button
                        type="button"
                        data-design-control
                        aria-label={gt`Size and name, ${{ size: text }}`}
                        className="shrink-0 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-inset"
                      />
                    }
                  >
                    <span className={DESIGN_SIZE_CLASS}>{text}</span>
                  </PopoverTrigger>
                  <PopoverPopup width="sm">
                    <FrameFields
                      frame={selected.element}
                      disabled={!canEdit}
                      onChange={changeSelected}
                    />
                  </PopoverPopup>
                </Popover>
              )
            }
          />
          <DesignWelcome
            environmentId={environmentId}
            elements={elements}
            isLoaded={page !== null}
            canEdit={canEdit}
            isPageEmpty={top.length === 0 && !isLooking}
            isDrawing={tool !== "select" && tool !== "hand"}
            canvas={canvas}
          />
          <div className="pointer-events-none absolute inset-x-2 bottom-4 flex justify-center">
            {isPast ? null : readOnly || isNewer ? (
              <p className="popup-surface rounded-xl px-3 py-2 text-center text-muted-foreground text-xs">
                {isNewer
                  ? gt`A newer version of Yunoo made this design. Update this server to change it.`
                  : gt`This device can look at designs, not change them.`}
              </p>
            ) : (
              <div
                role="toolbar"
                aria-label={gt`Tools`}
                className="popup-surface pointer-events-auto flex items-center gap-1 rounded-xl p-1"
              >
                <ToolButton
                  icon={MousePointer2Icon}
                  label={gt({ context: "design tool" })`Select`}
                  shortcut="V"
                  active={tool === "select"}
                  onClick={() => chooseTool("select")}
                />
                <ToolButton
                  icon={HandIcon}
                  label={gt({ context: "design tool, moves the canvas" })`Hand`}
                  shortcut="H"
                  active={tool === "hand"}
                  onClick={() => chooseTool("hand")}
                />
                <Separator orientation="vertical" className="mx-1 h-5" />
                <ToolButton
                  icon={FrameIcon}
                  label={gt`Frame`}
                  shortcut="F"
                  active={tool === "frame"}
                  disabled={!canEdit}
                  onClick={() => chooseTool("frame")}
                />
                <FrameFormats disabled={!canEdit} onChoose={chooseFrame} />
                <ShapeTools tool={tool} disabled={!canEdit} onChoose={chooseTool} />
                <ToolButton
                  icon={TypeIcon}
                  label={gt({ context: "design tool, writes on the canvas" })`Text`}
                  shortcut="T"
                  active={tool === "text"}
                  disabled={!canEdit}
                  onClick={() => chooseTool("text")}
                />
              </div>
            )}
          </div>
        </div>
        {history?.panel ?? (
          <aside className="@min-[60rem]/design:block hidden w-65 shrink-0 overflow-y-auto border-border border-s">
            {selected === null ? (
              <NewFrameChoices disabled={!canEdit} onChoose={chooseFrame} />
            ) : (
              <SelectedElement node={selected} disabled={!canEdit} onChange={changeSelected} />
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

function FrameFormats({
  disabled,
  onChoose,
}: {
  readonly disabled: boolean;
  readonly onChoose: (frame: NewDesignFrame) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        render={<Button size="icon-xs" variant="ghost-muted" aria-label={gt`Frame formats`} />}
      >
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverPopup side="top" align="center" sideOffset={10} padding="none" width="sm">
        <NewFrameChoices
          disabled={disabled}
          onChoose={(frame) => {
            setOpen(false);
            onChoose(frame);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

/** What is selected, in the side panel. */
function SelectedElement({
  node: { element },
  disabled,
  onChange,
}: {
  readonly node: DesignNode;
  readonly disabled: boolean;
  readonly onChange: (props: DesignProps) => void;
}) {
  const messages = useMessages();
  const { icon: Icon, label } = elementKind(element);
  return (
    <section aria-label={messages(label)} className="flex flex-col gap-3 p-4">
      <h2 className="flex items-center gap-2 font-medium text-sm">
        <Icon className="size-4 text-muted-foreground" />
        {messages(label)}
      </h2>
      {element.type === "frame" ? (
        <FrameFields frame={element} disabled={disabled} onChange={onChange} />
      ) : null}
    </section>
  );
}

const noStore = () => () => undefined;

function ZoomMenu({
  camera,
  hasSelection,
  onZoomBy,
  onZoomTo,
  onShowAll,
  onShowSelected,
  focusAfter,
}: {
  readonly camera: DesignCameraStore | null;
  readonly hasSelection: boolean;
  readonly onZoomBy: (by: 1 | -1) => void;
  readonly onZoomTo: (zoom: number) => void;
  readonly onShowAll: () => void;
  readonly onShowSelected: () => void;
  readonly focusAfter: RefObject<HTMLDivElement | null>;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const zoom = useSyncExternalStore(
    camera?.subscribe ?? noStore,
    // Null while the file loads: any number there would be replaced a moment later.
    () => {
      const view = camera?.get() ?? null;
      return view === null ? null : Math.round(view.zoom * 100) / 100;
    },
  );
  const text =
    zoom === null ? "" : new Intl.NumberFormat(locale, { style: "percent" }).format(zoom);
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="sm" variant="ghost-muted" aria-label={gt`Zoom, ${{ zoom: text }}`} />}
      >
        <span className="min-w-12 text-end tabular-nums">{text}</span>
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="end" finalFocus={focusAfter}>
        <MenuItem onClick={() => onZoomBy(1)}>
          <T>Zoom in</T>
          <MenuShortcut>+</MenuShortcut>
        </MenuItem>
        <MenuItem onClick={() => onZoomBy(-1)}>
          <T>Zoom out</T>
          <MenuShortcut>−</MenuShortcut>
        </MenuItem>
        <MenuItem onClick={() => onZoomTo(1)}>
          <T>Actual size</T>
          <MenuShortcut>⇧0</MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuItem onClick={onShowAll}>
          <T>Show everything</T>
          <MenuShortcut>⇧1</MenuShortcut>
        </MenuItem>
        <MenuItem disabled={!hasSelection} onClick={onShowSelected}>
          <T>Show the selection</T>
          <MenuShortcut>⇧2</MenuShortcut>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
