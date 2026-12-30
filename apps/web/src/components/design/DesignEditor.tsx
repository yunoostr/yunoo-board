import { designChildren, withDesignOperations } from "@yunoo/client-runtime/state/design";
import {
  DESIGN_FORMAT,
  DESIGN_LIMITS,
  type DesignElement,
  DesignElementId,
  type DesignOperation,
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
  type ClipboardEvent,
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
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { requestConfirmDialog } from "~/confirmDialog";
import { writeTextWithExecCommand } from "~/hooks/useCopyToClipboard";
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
import {
  type CopiedDesign,
  copyDesign,
  DESIGN_CLIPBOARD,
  lastCopied,
  pasteDesign,
  readCopied,
  textOfCopied,
  writeCopied,
} from "./designClipboard";
import { DesignEditActions } from "./DesignEditActions";
import { DesignElementFields } from "./DesignElementFields";
import { type NewDesignFrame, NewFrameChoices } from "./DesignFields";
import { type DesignPageActions, DesignPages, pageName } from "./DesignPages";
import { elementKind, SHAPE_TOOLS, ShapeTools, ToolButton } from "./DesignShapeTools";
import { textOf } from "./designText";
import { DesignLayers } from "./layers/DesignLayers";
import { useOpenLayers } from "./layers/useOpenLayers";
import { designTree, isLocked, placeOf } from "./designTree";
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
import { colorsIn } from "./style/designEntries";
import type { useDesignFile } from "./useDesignFile";
import { useDesignFonts } from "./useDesignFonts";
import { DesignExport, DesignExportButton } from "./export/DesignExport";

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
      }
    | undefined;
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
}: DesignEditorProps) {
  const gt = useGT();
  const canvas = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<DesignSize | null>(null);
  const [tool, setTool] = useState<DesignTool>("select");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const shownPageId = useShownDesignPage(fileKey);

  const file = design?.file ?? null;
  const saved = design?.elements ?? NO_ELEMENTS;
  /** Settings being looked for, as a color under a drag: on this screen only. */
  const [preview, setPreview] = useState<{ readonly id: string; readonly props: DesignProps }>();
  const previewed = saved.get(preview?.id ?? "");
  const elements =
    preview === undefined || previewed === undefined
      ? saved
      : withDesignOperations(saved, [updateOf(previewed, preview.props)]);
  const pages = designChildren(elements, null);
  const page = pages.find(({ id }) => id === shownPageId) ?? pages[0] ?? null;
  /** The fill whose settings are open, on this element: its gradient can be placed on the drawing. */
  const [openFill, setOpenFill] = useState<{ readonly element: string; readonly id: string }>();
  /** The settings in a bubble, where there is no room for the side panel. */
  const [isBubbleOpen, setIsBubbleOpen] = useState(false);
  const fonts = useDesignFonts();
  const tree = page === null ? null : designTree(elements, page.id, fonts);
  const top = tree?.top ?? [];
  const extents = top.map(({ extent }) => extent);
  const frameCount = top.filter(({ element }) => element.type === "frame").length;
  const selected = tree?.nodes.get(selectedId ?? "") ?? null;
  // Selected again later, it does not start with the handles of a gradient.
  if (openFill !== undefined && openFill.element !== selected?.element.id) setOpenFill(undefined);
  const openLayers = useOpenLayers(tree, selected?.element.id ?? null);
  const isNewer = file !== null && file.format > DESIGN_FORMAT;
  const isPast = history?.banner !== undefined;
  const isLooking = history?.isLooking ?? false;
  const canEdit = design !== null && file !== null && !readOnly && !isNewer && !isLooking;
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
  const change = (operations: ReadonlyArray<DesignOperation>) => {
    setPreview(undefined);
    if (canEdit && operations.length > 0) design?.change(operations);
  };
  const setSettings = (props: DesignProps) => {
    // As it is saved: a preview would count as a change of its own.
    const element = saved.get(selectedId ?? "");
    if (element !== undefined) change([updateOf(element, props)]);
  };
  const canChangeSelected =
    canEdit && tree !== null && selected !== null && !isLocked(tree, selected.element.id);

  const turn = (way: "undo" | "redo") => {
    if (design === null || !canEdit) return;
    setPreview(undefined);
    const shown = design.turn(way);
    if (shown !== null && shown !== page?.id) showDesignPage(fileKey, shown);
    focusCanvas();
  };
  const deleteSelected = () => {
    if (selected === null || file === null || !canChangeSelected) return;
    change([deleteOf(selected.element, file.revision)]);
  };
  const sayTooMuch = () => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`This is too much to paste at once`,
        description: gt`An element and what it holds can be ${{ most: DESIGN_LIMITS.operations }} elements at most.`,
      }),
    );
  };
  const paste = (copied: CopiedDesign) => {
    if (tree === null || !canEdit) return;
    const { operations, id, rect } = pasteDesign(tree, copied, camera?.get() ?? MIDDLE);
    if (operations.length > DESIGN_LIMITS.operations) return sayTooMuch();
    change(operations);
    setSelectedId(id);
    setTool("select");
    move((view, within) => revealed(view, rect, within));
  };
  /** Whether a copy, cut or paste is for the drawing: text being typed keeps its own. */
  const isForDrawing = ({ target, currentTarget }: ClipboardEvent<HTMLDivElement>) =>
    target instanceof Node && currentTarget.contains(target) && !isEditableFocused(target);
  const onCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    if (selected === null || !isForDrawing(event)) return;
    const isCut = event.type === "cut";
    if (isCut && !canChangeSelected) return;
    event.preventDefault();
    const copied = copyDesign(saved, selected.element, isCut);
    if (isCut && copied.elements.length > DESIGN_LIMITS.operations) return sayTooMuch();
    event.clipboardData.setData(DESIGN_CLIPBOARD, writeCopied(copied));
    event.clipboardData.setData("text/plain", textOfCopied(copied));
    if (isCut) deleteSelected();
  };
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!isForDrawing(event)) return;
    const copied = readCopied(event.clipboardData.getData(DESIGN_CLIPBOARD));
    if (copied === null) return;
    event.preventDefault();
    paste(copied);
  };
  const copyFromMenu = () => {
    if (selected === null) return;
    const copied = copyDesign(saved, selected.element, false);
    // A browser that refuses still leaves the copy to the menu's Paste.
    writeTextWithExecCommand(textOfCopied(copied), { [DESIGN_CLIPBOARD]: writeCopied(copied) });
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
            ? gt`Delete the page “${{ name }}” and everything on it?`
            : gt`Delete the page “${{ name }}” and ${plural({ count }, { one: "the frame it holds", other: part`the ${{ count }} frames it holds` })}?`,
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
    // Popups are portals: React hands over their keys too. What they changed is undone from there.
    const isInPopup = !(target instanceof Node) || !currentTarget.contains(target);
    if (isInPopup && !event.ctrlKey && !event.metaKey) return;
    if (event.defaultPrevented || event.altKey || isEditableFocused(target)) return;
    const run = event.ctrlKey || event.metaKey ? turnAction(event) : keyAction(event);
    if (run === null) return;
    event.preventDefault();
    event.stopPropagation();
    run();
  };
  const turnAction = ({ key, shiftKey }: KeyboardEvent): (() => void) | null => {
    const pressed = key.toLowerCase();
    if (pressed === "z") return () => turn(shiftKey ? "redo" : "undo");
    return pressed === "y" && !shiftKey ? () => turn("redo") : null;
  };
  const keyAction = ({ code, key, shiftKey }: KeyboardEvent): (() => void) | null => {
    if (shiftKey && code === "Digit0") return () => zoomTo(1);
    if (shiftKey && code === "Digit1") return showAll;
    if (shiftKey && code === "Digit2") return showSelected;
    if (key === "+" || key === "=") return () => zoomBy(1);
    if (key === "-") return () => zoomBy(-1);
    if (key === "Delete" || key === "Backspace") return canChangeSelected ? deleteSelected : null;
    if (key === "Escape") {
      if (tool !== "select") return () => setTool("select");
      return selected === null ? null : () => setSelectedId(null);
    }
    const found = KEYS.find(
      (each) => each.key === key.toLowerCase() && (each.shift ?? false) === shiftKey,
    );
    return found === undefined ? null : () => chooseTool(found.tool);
  };

  const fieldsOf = (placeOnDrawing?: (id: string) => ReactNode) =>
    tree === null || selected === null ? null : (
      <DesignElementFields
        tree={tree}
        node={selected}
        saved={saved.get(selected.element.id) ?? selected.element}
        disabled={!canChangeSelected}
        onChange={change}
        onPreview={(props) =>
          setPreview(props === null ? undefined : { id: selected.element.id, props })
        }
        onSet={setSettings}
        fileColors={() => colorsIn(saved.values())}
        onOpenFill={(id) =>
          setOpenFill(id === null ? undefined : { element: selected.element.id, id })
        }
        placeOnDrawing={placeOnDrawing}
      />
    );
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
      data-owns-undo
      className="@container/design flex min-h-0 flex-1 flex-col"
      onKeyDown={onKeyDown}
      onCopy={onCopy}
      onCut={onCopy}
      onPaste={onPaste}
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
        {/* What follows stays where it is once the name of the page is there. */}
        <div className="flex-1" />
        {readOnly || isNewer ? null : (
          <DesignEditActions
            canUndo={design?.canUndo === true}
            canRedo={design?.canRedo === true}
            onTurn={turn}
            canEdit={canEdit}
            canCopy={selected !== null}
            canDelete={canChangeSelected}
            onCopy={copyFromMenu}
            onPaste={() => {
              const copied = lastCopied();
              if (copied !== null) paste(copied);
            }}
            onDelete={deleteSelected}
            focusAfter={canvas}
          />
        )}
        <ZoomMenu
          camera={camera}
          hasSelection={selected !== null}
          onZoomBy={zoomBy}
          onZoomTo={zoomTo}
          onShowAll={showAll}
          onShowSelected={showSelected}
          focusAfter={canvas}
        />
        <DesignExportButton
          tree={tree}
          node={selected}
          // The side panel has it already, where there is one.
          className={history?.panel === undefined ? "@min-[60rem]/design:hidden" : undefined}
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
            tool={isLooking ? "look" : tool}
            canEdit={canEdit}
            size={size}
            onResize={setSize}
            onSelect={(id) => {
              setSelectedId(id);
              setOpenFill(undefined);
            }}
            onChange={change}
            onDrawn={() => setTool("select")}
            onWrite={write}
            frameName={frameName}
            gradientId={openFill?.id ?? null}
            renderSize={(text) =>
              selected === null ? (
                <span className={DESIGN_SIZE_CLASS}>{text}</span>
              ) : (
                <Popover
                  open={isBubbleOpen}
                  onOpenChange={(open) => {
                    setIsBubbleOpen(open);
                    setOpenFill(undefined);
                  }}
                >
                  <PopoverTrigger
                    render={
                      <button
                        type="button"
                        data-design-control
                        aria-label={gt`Settings, ${{ size: text }}`}
                        className="shrink-0 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-inset"
                      />
                    }
                  >
                    <span className={DESIGN_SIZE_CLASS}>{text}</span>
                  </PopoverTrigger>
                  <PopoverPopup width="sm">
                    {fieldsOf((id) => (
                      <div className="px-3 pt-3">
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full"
                          onClick={() => {
                            setIsBubbleOpen(false);
                            setOpenFill({ element: selected.element.id, id });
                          }}
                        >
                          <T>Place on the drawing</T>
                        </Button>
                      </div>
                    ))}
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
              <>
                <SelectedElement element={selected.element}>{fieldsOf()}</SelectedElement>
                <DesignExport tree={tree} node={selected} />
              </>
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
  element,
  children,
}: {
  readonly element: DesignElement;
  readonly children: ReactNode;
}) {
  const messages = useMessages();
  const { icon: Icon, label } = elementKind(element);
  return (
    <section aria-label={messages(label)} className="flex flex-col gap-3 p-4">
      <h2 className="flex items-center gap-2 font-medium text-sm">
        <Icon className="size-4 text-muted-foreground" />
        {messages(label)}
      </h2>
      {children}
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
        <span className="min-w-13 text-end tabular-nums">{text}</span>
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
