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
import {
  expandDesignCopies,
  holdsDesignStates,
  isDesignComponent,
  isDesignCopy,
  readCopyPart,
  showComponent,
} from "@yunoo/shared/designCopies";
import { DESIGN_KEPT, designColorMode, resolveDesign } from "@yunoo/shared/designLibrary";
import { isDesignNote } from "@yunoo/shared/designNotes";
import { placeDesignElements } from "@yunoo/shared/designOrder";
import { designLinkOf, startScreen } from "@yunoo/shared/designScreens";
import { keepsDesignTrack } from "@yunoo/shared/designTracks";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  FrameIcon,
  HandIcon,
  MessageSquarePlusIcon,
  MessageSquareTextIcon,
  MousePointer2Icon,
  PlayIcon,
  ShapesIcon,
  TypeIcon,
} from "lucide-react";
import {
  createElement,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";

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
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { requestConfirmDialog } from "~/confirmDialog";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { writeTextWithExecCommand } from "~/hooks/useCopyToClipboard";
import { useServerConfigs } from "~/state/entities";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { isEditableFocused } from "~/lib/editableFocus";
import { cn, randomUUID } from "~/lib/utils";

import { useDesignCommenting } from "./comments/useDesignCommenting";
import type { DesignReview } from "./comments/useDesignReview";
import { CombineFields } from "./combine/CombineFields";
import { drawnAlone } from "./combine/combineShapes";
import { useCombining } from "./combine/useCombining";
import {
  type DesignCopyActions,
  DesignCopyFields,
  DesignCopyMenu,
} from "./copies/DesignCopyFields";
import {
  componentsIn,
  copyOf,
  detach,
  DRAGGED_COMPONENT,
  hasOwn,
  holdsItself,
  insertCopy,
  makeComponent,
  newlyKept,
  originalOf,
  ownOperations,
  resetPartPatch,
  resetPatch,
  withSeenOperations,
} from "./copies/designCopies";
import {
  addState,
  type LostStates,
  lostStates,
  replaceStates,
  statesOf,
} from "./copies/designStates";
import { DesignStatesFields, LostStatesDialog } from "./copies/DesignStatesFields";
import { LibraryComponents } from "./copies/LibraryComponents";
import { pageOf } from "./cursor/cursorSpots";
import { DesignCanvas, type DesignCanvasProps, type DesignTool } from "./DesignCanvas";
import {
  allBeside,
  canHoldTogether,
  deleteAll,
  groupsIn,
  holdTogether,
  isAll,
  isDrawnToScale,
  movable,
  outermost,
  placeAround,
  stack,
  toggleAll,
  ungroup,
} from "./designArrange";
import { DesignAlignFields, DesignBoxFields } from "./DesignArrangeFields";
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
import { type DesignCameraStore, designCamera } from "./designCameras";
import { useDesignPage } from "./designPage";
import {
  type CopiedDesign,
  copyDesign,
  DESIGN_CLIPBOARD,
  lastCopied,
  pasteDesign,
  readCopied,
  remember,
  textOfCopied,
  writeCopied,
} from "./designClipboard";
import {
  type DesignActions,
  DesignContextMenu,
  DesignEditActions,
  type DesignMenuPlace,
} from "./DesignEditActions";
import { DesignElementFields } from "./DesignElementFields";
import { type NewDesignFrame, NewFrameChoices } from "./DesignFields";
import { type DesignPageActions, DesignPages, pageName } from "./DesignPages";
import {
  elementKind,
  NOTE,
  PenTools,
  SHAPE_TOOLS,
  ShapeTools,
  ToolButton,
} from "./DesignShapeTools";
import { layerName, textOf } from "./designText";
import { DesignLibraryContext, designLibrary } from "./library/designLibrary";
import { DesignLibraryPanel } from "./library/DesignLibraryPanel";
import { DesignLayers } from "./layers/DesignLayers";
import { useOpenLayers } from "./layers/useOpenLayers";
import { DesignLinkFields, DesignStartField } from "./links/DesignLinkFields";
import { screensOf, topOf } from "./links/designLinks";
import { DesignTrial } from "./links/DesignTrial";
import { LinkMarks } from "./links/LinkMarks";
import { designTree, holderAt, isLockedByHand, outlinePlace } from "./designTree";
import {
  boundsOf,
  type DesignCamera,
  type DesignPoint,
  type DesignSize,
  fitted,
  fromMiddle,
  newFramePlace,
  nextZoom,
  pointAt,
  revealed,
  touches,
  visibleRect,
  zoomedAt,
} from "./designView";
import { DesignWelcome } from "./DesignWelcome";
import { pointOfShare, uprightAround } from "./designGeometry";
import { leftWhere } from "./designLines";
import { type DesignInMessages, useDesignInMessages } from "./messages/useDesignInMessages";
import "./fonts/designFontFiles";
import { useFontWriter } from "./fonts/useFontWriter";
import { PenBar } from "./pen/PenBar";
import { PenFields } from "./pen/PenFields";
import { usePen } from "./pen/usePen";
import { PENCIL_WIDTH, PencilBar } from "./pencil/PencilBar";
import { MaskFields } from "./mask/MaskFields";
import { canMask, mask } from "./mask/maskShapes";
import { colorsIn } from "./style/designEntries";
import { keepTrack, roomUnderTracks, tracksOf } from "./tracks/designTracks";
import { TrackMarks } from "./tracks/TrackMarks";
import { TrackRequestField } from "./tracks/TrackRequestField";
import type { useDesignFile } from "./useDesignFile";
import { useDesignFonts } from "./useDesignFonts";
import { useFollowedSides } from "./autolayout/DesignLayoutFields";
import { frameIcon } from "./designPresets";
import { useDesignSize } from "./useDesignSize";
import { useImageCrop } from "./images/DesignImageCrop";
import { type DesignPagePlace, useDesignImages } from "./images/useDesignImages";
import { DesignExport, DesignExportButton } from "./export/DesignExport";

/** How wide the canvas has to be for its tools to stay on one line with the hand, and with both pens. */
const HAND_ROOM = 388;
const PENS_ROOM = 424;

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
        /** Closes the panel, for another one in its place. */
        readonly onClose?: () => void;
      }
    | undefined;
  /** Absent before the server is known. */
  readonly messages?: DesignInMessages;
  readonly review?: DesignReview;
}

const KEYS: ReadonlyArray<{ tool: DesignTool; key: string; shift?: boolean | undefined }> = [
  { tool: "select", key: "v" },
  { tool: "hand", key: "h" },
  { tool: "frame", key: "f" },
  { tool: "text", key: "t" },
  { tool: "note", key: "n" },
  { tool: "pen", key: "p" },
  { tool: "pencil", key: "p", shift: true },
  { tool: "comment", key: "c" },
  ...SHAPE_TOOLS.flatMap(({ tool, key, shift }) =>
    key === undefined ? [] : [{ tool, key, shift }],
  ),
];
/** Keys of the drawing that mean something else in the rest of the app. */
const OWN_SHORTCUTS = "mod+a mod+d mod+g mod+shift+g mod+shift+h mod+shift+l";
const DESIGN_SIZE_CLASS =
  "block shrink-0 whitespace-nowrap rounded-md bg-primary px-1.5 py-0.5 font-medium text-2xs text-primary-foreground tabular-nums";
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
  review,
}: DesignEditorProps) {
  const gt = useGT();
  const translated = useMessages();
  const target = messages?.design;
  const canvas = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<DesignSize | null>(null);
  const hasRoomFor = (width: number) => size === null || size.width >= width;
  const [tool, setTool] = useState<DesignTool>("select");
  const [selection, setSelection] = useState<ReadonlyArray<string>>([]);
  const [isAdding, setIsAdding] = useState(false);
  const [menuAt, setMenuAt] = useState<DesignMenuPlace | null>(null);
  const sizeText = useDesignSize();
  const followedSides = useFollowedSides();
  const { shownId: shownPageId, show: showPage, waitingId, follow } = useDesignPage(fileKey);
  const [isPressed, setIsPressed] = useState(false);
  const [isWriting, setIsWriting] = useState(false);

  const file = design?.file ?? null;
  const saved = design?.elements ?? NO_ELEMENTS;
  /** Settings being looked for, as a color under a drag: on this screen only. */
  const [preview, setPreview] = useState<{ readonly id: string; readonly props: DesignProps }>();
  /** With the copies of components as the frames they show, which is what the hands work on. */
  const whole = expandDesignCopies(saved);
  const previewed = whole.get(preview?.id ?? "");
  const elements =
    preview === undefined || previewed === undefined
      ? saved
      : withSeenOperations(saved, [updateOf(previewed, preview.props)]);
  const seen = expandDesignCopies(elements);
  const pages = designChildren(elements, null);
  const page = pages.find(({ id }) => id === shownPageId) ?? pages[0] ?? null;
  /** The fill whose settings are open, on this element: its gradient can be placed on the drawing. */
  const [openFill, setOpenFill] = useState<{ readonly element: string; readonly id: string }>();
  /** The settings in a bubble, where there is no room for the side panel. */
  const [isBubbleOpen, setIsBubbleOpen] = useState(false);
  const fonts = useDesignFonts();
  const tree = useCombining(page?.id ?? null, () =>
    page === null ? null : designTree(elements, page.id, fonts),
  );
  const top = tree?.top ?? [];
  const extents = top.map(({ extent }) => extent);
  const frameCount = top.filter(({ element }) => element.type === "frame").length;
  const selectedIds = selection.filter((id) => tree?.nodes.has(id) === true);
  const chosen = tree === null ? [] : outermost(tree, selectedIds);
  const changeable = tree === null ? [] : movable(tree, selectedIds);
  /** The selected element, when there is only one. */
  const selected = chosen.length === 1 ? chosen[0]! : null;
  // Selected again later, it does not start with the handles of a gradient.
  if (openFill !== undefined && openFill.element !== selected?.element.id) setOpenFill(undefined);
  if (isBubbleOpen && chosen.length === 0) setIsBubbleOpen(false);
  /** What the file has saved, for a server that knows of it. */
  const capabilities = useServerConfigs().get(environmentId)?.environment.capabilities;
  const hasLibrary = capabilities?.designLibrary === true;
  const hasComponents = capabilities?.designComponents === true;
  const knowsCombinations = capabilities?.designCombine === true;
  const knowsMasks = capabilities?.designMasks === true;
  const hasNotes = capabilities?.designNotes === true;
  const library = hasLibrary
    ? designLibrary(elements, designColorMode(seen, selected?.element.id ?? null))
    : null;
  const [isInLibrary, setIsInLibrary] = useState(false);
  /** What waits for the state that copies are to show instead of a deleted one. */
  const [losing, setLosing] = useState<{
    readonly operations: ReadonlyArray<DesignOperation>;
    readonly lost: LostStates;
  } | null>(null);
  /** The page that is being tried, over the editor, which stays as it is. */
  const [triedPage, setTriedPage] = useState<string | null>(null);
  const isTrying = tree !== null && triedPage === tree.page;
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
    elements: seen,
    fonts,
    size,
    selection,
    // A message knows a copy, not the parts that its component draws in it.
    chosenIds: [...new Set(chosen.map(({ element }) => copyOf(element.id)))],
    isLooking,
    onLeaveVersion: history?.onLeave,
    onSelect: (id) => setSelection([id]),
  });
  const isCommenting = tool === "comment";
  const noChange = isNewer
    ? gt`A newer version of Yunoo made this design. Update this server to change it.`
    : readOnly
      ? gt`This device can look at designs, not change them.`
      : null;
  const {
    hasTool: hasCommentTool,
    canComment,
    onPoint,
    renderPins,
    panel: commentsPanel,
    bar: reviewBar,
    reminder,
  } = useDesignCommenting({
    environmentId,
    fileKey,
    messages,
    file,
    elements: seen,
    tree,
    size,
    canEdit,
    isOn: isCommenting,
    canvas,
    onTurn: (isOn) => chooseTool(isOn ? "comment" : "select"),
    review,
    readOnly: noChange,
  });
  // The history was opened from its button, or the design can no longer be changed.
  if (isCommenting && (!canComment || history?.panel !== undefined)) setTool("select");
  const panel = commentsPanel ?? history?.panel;
  // Before the file is there, the page it was last open on says where it was looked at.
  const cameraPageId = page?.id ?? shownPageId;
  const camera = cameraPageId === null ? null : designCamera(`${environmentId}:${cameraPageId}`);

  const focusCanvas = () => canvas.current?.focus({ preventScroll: true });
  const chooseTool = (next: DesignTool) => {
    if (next === "note" && !hasNotes) return;
    if (next === "comment") {
      if (!canComment) return;
      history?.onClose?.();
      setSelection([]);
    }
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
      return bounds === null || tree === null
        ? { x: 0, y: 0, zoom: 1 }
        : fitted(bounds, within, 1, roomUnderTracks(tree));
    });
  const showSelected = () => {
    const place = tree === null ? null : placeAround(tree, chosen);
    if (place === null) return;
    const bounds = uprightAround(place);
    move((_, within) => fitted(bounds, within, 4));
  };

  /** A layer's row tells nothing of a view that is elsewhere: this goes there. */
  const selectLayer = (id: string) => {
    setSelection([id]);
    const node = tree?.nodes.get(id);
    if (tree === null || node === undefined) return;
    const bounds = uprightAround(outlinePlace(tree, node));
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
    setSelection([id]);
    setTool("select");
    move((view, within) => revealed(view, rect, within));
  };
  const sayTooMuch = () => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`This is too much at once`,
        description: gt`One change can be of ${{ most: DESIGN_LIMITS.operations }} elements at most, with what they hold.`,
      }),
    );
  };
  /** What is done to the elements of the file themselves. */
  const send = (operations: ReadonlyArray<DesignOperation>, isOnTop = true): boolean => {
    setPreview(undefined);
    if (!canEdit || operations.length === 0) return false;
    if (operations.length > DESIGN_LIMITS.operations) {
      sayTooMuch();
      return false;
    }
    const after = withDesignOperations(saved, operations);
    if (holdsItself(after)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`A component cannot hold itself`,
          description: gt`This one is already in what you put here, or in one of its copies.`,
        }),
      );
      return false;
    }
    const kept = newlyKept(saved, after);
    design?.change(operations, isOnTop);
    if (kept.length > 0) {
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: gt`The copies stay as they are`,
          description: gt`Their original was deleted. Select a copy to restore it.`,
        }),
      );
    }
    return true;
  };
  /**
   * `isOnTop` is false for what several elements do together. What is done to a copy or in it becomes
   * what the copy says instead of its component. Returns whether it was sent.
   */
  const change = (operations: ReadonlyArray<DesignOperation>, isOnTop = true): boolean =>
    send(ownOperations(saved, operations), isOnTop);
  const changeTogether = (operations: ReadonlyArray<DesignOperation>) => change(operations, false);
  const writeWithFont = useFontWriter({ saved, canEdit, fonts, change });
  const setSettings = (props: DesignProps, also: ReadonlyArray<DesignOperation> = []) => {
    // As it is saved: a preview would count as a change of its own.
    const element = whole.get(selected?.element.id ?? "");
    if (element !== undefined) change([...also, updateOf(element, props)]);
  };
  const fileColors = () => colorsIn(resolveDesign(saved).values());
  const canChangeSelected = canEdit && changeable.length > 0;
  const copyPart = selected === null ? null : readCopyPart(selected.element.id);
  /** A part of a copy stays where it is, and takes a text, colors and images of its own. */
  const canSetSelected =
    canEdit &&
    (changeable.length > 0 ||
      (tree !== null && copyPart !== null && !isLockedByHand(tree, selected!.element.id)));
  const revision = file?.revision ?? 0;
  const pen = usePen({
    tree,
    revision,
    selectedIds,
    tool,
    canEdit,
    onChange: changeTogether,
    onSelect: (id) => setSelection([id]),
    onTool: setTool,
  });
  const [pencilWidth, setPencilWidth] = useState(PENCIL_WIDTH);
  // The size it opens from makes room for the points.
  if (isBubbleOpen && pen.state !== null) setIsBubbleOpen(false);

  const turn = (way: "undo" | "redo") => {
    if (design === null || !canEdit || (way === "undo" && pen.undoStart())) return;
    setPreview(undefined);
    const shown = design.turn(way);
    if (shown !== null && shown !== page?.id) showPage(shown);
    focusCanvas();
  };
  /** Deletes elements, once it is known what the copies of a state that goes show instead. */
  const sendDeletion = (operations: ReadonlyArray<DesignOperation>) => {
    const [lost] = lostStates(saved, operations);
    if (lost !== undefined) return setLosing({ operations, lost });
    if (!send(operations, false) || !keepsDesignTrack(operations) || history === undefined) return;
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: gt`This track is kept`,
        description: gt`What left the page is in the history.`,
      }),
    );
  };
  const remove = (ids: ReadonlyArray<string>) => {
    if (tree === null || !canEdit) return;
    sendDeletion(ownOperations(saved, deleteAll(tree, ids, revision)));
  };
  /** The file may have changed while the question was open: who shows what is read again. */
  const removeLosing = (instead: string) => {
    if (losing === null) return;
    const [now] = lostStates(saved, losing.operations);
    if (now !== undefined && !now.others.some(({ id }) => id === instead)) {
      setLosing({ ...losing, lost: now });
      return;
    }
    const operations =
      now === undefined
        ? losing.operations
        : replaceStates(saved, losing.operations, now.lost, instead);
    sendDeletion(operations);
  };
  const deleteSelected = () => remove(selectedIds);
  /** On the page that is open, or at `place`, for a copy that had to wait for its files. */
  const putDown = (copied: CopiedDesign, place?: DesignPagePlace) => {
    if (tree === null || !canEdit) return;
    const isHere = place === undefined || place.page === tree.page;
    const on = isHere ? tree : designTree(saved, place.page, fonts);
    const { operations, ids, rect } = pasteDesign(
      on,
      copied,
      place?.at ?? camera?.get() ?? MIDDLE,
      hasLibrary ? (id) => saved.has(id) : null,
      hasComponents
        ? (id) => {
            const component = saved.get(id);
            return component !== undefined && isDesignComponent(component);
          }
        : null,
      hasNotes,
    );
    const sent = knowsCombinations && knowsMasks ? operations : drawnAlone(on, operations);
    if (!change(sent) || !isHere || (place !== undefined && isBusy())) return;
    setSelection(ids);
    setTool("select");
    move((view, within) => revealed(view, rect, within));
  };
  const source = target === undefined ? null : { environmentId, target };
  const crop = useImageCrop({
    tree,
    selectedId: selected?.element.id ?? null,
    canEdit: canSetSelected,
    camera,
    onChange: change,
    onDone: focusCanvas,
  });
  /**
   * Whether the hands are on something else by the time an image is there: words being written, here
   * or in the conversation, a crop or a path. Selecting the image would end it, or take its keys.
   */
  const isBusy = () => isEditableFocused() || crop.open !== null || pen.state !== null;
  const images = useDesignImages({
    source,
    tree,
    saved: whole,
    selected,
    canEdit,
    camera,
    canvas,
    change,
    onSelect: (ids) => {
      if (isBusy()) return;
      setSelection(ids);
      setTool("select");
      focusCanvas();
    },
    onBrought: putDown,
    onCrop: crop.start,
  });
  const { paste } = images;
  /** Another page would take the canvas away, with what is being drawn on it. */
  const hasHandsOn =
    isPressed ||
    isWriting ||
    isLooking ||
    (tool !== "select" && tool !== "hand" && !isCommenting) ||
    pen.state !== null ||
    crop.open !== null ||
    menuAt !== null ||
    images.isAdding;
  const followBot = useEffectEvent(follow);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the bot's page waits for the hands; before the paint, so that no press comes between
  useLayoutEffect(() => {
    if (waitingId !== null && !hasHandsOn) followBot();
  }, [waitingId, hasHandsOn]);
  const copySelected = (isCut = false) =>
    tree === null
      ? null
      : copyDesign(
          tree,
          saved,
          isCut ? changeable.map(({ element }) => element.id) : selectedIds,
          isCut,
          source ?? undefined,
        );
  /** Puts a copy of a component down, around `at` or in the middle of what is seen. */
  const insert = (id: string, at: DesignPoint | null) => {
    const component = saved.get(id);
    const from = pageOf(saved, id);
    if (tree === null || from === null || component === undefined) return;
    if (!isDesignComponent(component)) return;
    const box = designTree(saved, from, fonts).nodes.get(id)?.box;
    if (box === undefined) return;
    const middle = at ?? camera?.get() ?? MIDDLE;
    const made = insertCopy(tree, holderAt(tree, middle), component, box, middle);
    const isInFrame =
      at !== null ||
      (holderAt(tree, middle) !== tree.page &&
        !holdsItself(withDesignOperations(saved, made.operations)));
    const rect = newFramePlace(extents, box, middle);
    const beside = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const { operations, id: copy } = isInFrame
      ? made
      : insertCopy(tree, tree.page, component, box, beside);
    if (!change(operations)) return;
    setSelection([copy]);
    setTool("select");
    if (!isInFrame) move((view, within) => revealed(view, rect, within));
    focusCanvas();
  };
  const dropProps = {
    ...images.dropProps,
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(DRAGGED_COMPONENT)) {
        return images.dropProps.onDragOver(event);
      }
      if (!canEdit) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDrop: (event: DragEvent) => {
      const id = event.dataTransfer.getData(DRAGGED_COMPONENT);
      const view = camera?.get() ?? null;
      if (id === "") return images.dropProps.onDrop(event);
      event.preventDefault();
      if (canEdit && view !== null && canvas.current !== null) {
        insert(id, pointAt(view, fromMiddle(canvas.current, event)));
      }
    },
  };
  /** The copy of the file that is selected, or that a part of is. */
  const copy = selected === null ? undefined : saved.get(copyOf(selected.element.id));
  const original =
    selected === null || !isDesignCopy(selected.element)
      ? null
      : originalOf(whole, selected.element);
  /** Shows an element, on the page it is on. */
  const showElement = (elements: ReadonlyMap<string, DesignElement>, id: string) => {
    const on = pageOf(elements, id);
    if (on === null) return;
    const there = designTree(elements, on, fonts);
    const node = there.nodes.get(id);
    if (node === undefined) return;
    if (on !== page?.id) showPage(on);
    setSelection([id]);
    if (size === null) return;
    designCamera(`${environmentId}:${on}`).set(
      fitted(uprightAround(outlinePlace(there, node)), size),
    );
  };
  /** Puts a component that was deleted back on this page, beside the rest, with what holds it. */
  const restoreOriginal = (id: string) => {
    let top = saved.get(id);
    while (top !== undefined && top.parentId !== DESIGN_KEPT) top = saved.get(top.parentId ?? "");
    const box = designTree(saved, DESIGN_KEPT, fonts).nodes.get(top?.id ?? "")?.box;
    if (tree === null || top === undefined || box === undefined) return;
    const others = designChildren(saved, tree.page);
    const { orders, moved } = placeDesignElements(others, others.length);
    const { x, y } = newFramePlace(extents, box, camera?.get() ?? MIDDLE);
    const operations = [
      ...makeRoom(others, moved),
      moveOf(top, orders[0]!, DesignElementId.make(tree.page)),
      updateOf(top, { x, y }),
    ];
    if (send(operations, false)) showElement(withDesignOperations(saved, operations), id);
  };
  const reset =
    copy === undefined || selected === null
      ? null
      : copyPart === null
        ? resetPatch(copy)
        : hasOwn(copy, copyPart.path)
          ? resetPartPatch(copyPart.path)
          : null;
  const detachable =
    canChangeSelected && copy !== undefined && copyPart === null && isDesignCopy(copy)
      ? copy
      : null;
  const statesIn = (of: DesignElement, shown: DesignElement): DesignCopyActions["states"] => {
    const all = statesOf(saved, shown);
    const onChoose = (id: string) => send([updateOf(of, showComponent(saved, of, id))]);
    return all.length < 2 ? null : { shown: shown.id, all, onChoose };
  };
  /** The component that is selected, or the frame around its states. */
  const component =
    hasComponents &&
    selected !== null &&
    (isDesignComponent(selected.element) || holdsDesignStates(selected.element))
      ? (saved.get(selected.element.id) ?? null)
      : null;
  const addStateTo = (of: DesignElement) => {
    const from = holdsDesignStates(of) ? statesOf(saved, of).at(-1) : of;
    if (tree === null || from === undefined) return;
    const first = gt({ context: "the first state of a component" })`Normal`;
    const next = (number: number) => gt`State ${{ number }}`;
    const made = addState(saved, tree, from, { first, next }, revision);
    if (made !== null && send(made.operations, false)) setSelection([made.id]);
  };
  const copyActions: DesignCopyActions = {
    onDetach:
      copyPart !== null
        ? null
        : () => {
            if (detachable === null) return;
            const { operations, id } = detach(saved, detachable, revision);
            if (send(operations, false)) setSelection([id]);
          },
    onReset: copy === undefined || reset === null ? null : () => send([updateOf(copy, reset)]),
    states:
      copy === undefined || original === null || original.isDeleted || copyPart !== null
        ? null
        : statesIn(copy, original.element),
    original: original && {
      isDeleted: original.isDeleted,
      onShow: () =>
        original.isDeleted
          ? restoreOriginal(original.element.id)
          : showElement(saved, original.element.id),
    },
  };
  const makeSelectedComponent = () => {
    if (tree === null) return;
    const number = componentsIn(saved).length + 1;
    const made = makeComponent(tree, selectedIds, gt`Component ${{ number }}`, revision);
    if (made !== null && changeTogether(made.operations)) setSelection([made.id]);
  };
  const actions: DesignActions = {
    canEdit,
    onMakeComponent: !hasComponents ? null : makeSelectedComponent,
    canMakeComponent:
      canChangeSelected &&
      component === null &&
      tree !== null &&
      canHoldTogether(tree, selectedIds),
    onDetach: detachable === null ? null : copyActions.onDetach,
    hasSelection: chosen.length > 0,
    canChange: changeable.length > 0,
    canHold: tree !== null && canHoldTogether(tree, selectedIds),
    canUngroup: tree !== null && groupsIn(tree, selectedIds).length > 0,
    isLocked: tree !== null && isAll(tree, selectedIds, "locked"),
    isHidden: tree !== null && isAll(tree, selectedIds, "hidden"),
    onCopy: () => {
      const copied = copySelected();
      if (copied === null) return;
      remember(copied);
      // A browser that refuses still leaves the copy to the menu's Paste.
      writeTextWithExecCommand(textOfCopied(copied), { [DESIGN_CLIPBOARD]: writeCopied(copied) });
    },
    onPaste: () => {
      const copied = lastCopied();
      if (copied !== null) paste(copied);
    },
    onDuplicate: () => {
      // A state beside the others is another state. Anywhere else it would be a copy.
      if (
        component !== null &&
        isDesignComponent(component) &&
        statesOf(saved, component).length > 0
      ) {
        if (canChangeSelected) addStateTo(component);
        return;
      }
      const copied = copySelected();
      if (copied !== null) paste(copied);
    },
    onDelete: deleteSelected,
    onHold: (type) => {
      if (tree === null) return;
      const id = randomUUID();
      const props = type === "frame" ? { name: frameName } : {};
      const operations = holdTogether(tree, selectedIds, { id, type, props }, revision);
      if (changeTogether(operations)) setSelection([id]);
    },
    onUngroup: () => {
      if (tree === null) return;
      const groups = groupsIn(tree, selectedIds);
      const others = chosen.filter((node) => !groups.includes(node));
      if (!changeTogether(ungroup(tree, selectedIds, revision))) return;
      const held = groups.flatMap(({ children }) => children);
      setSelection([...others, ...held].map(({ element }) => element.id));
    },
    mask: !knowsMasks
      ? undefined
      : {
          isOn: selected?.element.type === "mask",
          canTurn:
            canChangeSelected &&
            tree !== null &&
            (selected?.element.type === "mask" || canMask(tree, selectedIds)),
        },
    onMask: () => {
      if (tree === null || actions.mask?.canTurn !== true) return;
      if (actions.mask.isOn) return actions.onUngroup();
      const id = randomUUID();
      if (changeTogether(mask(tree, selectedIds, id, revision))) setSelection([id]);
    },
    onStack: (to) => {
      if (tree !== null) changeTogether(stack(tree, selectedIds, to));
    },
    onToggle: (setting) => {
      if (tree !== null) change(toggleAll(tree, selectedIds, setting), chosen.length < 2);
    },
  };
  /** Whether a copy, cut or paste is for the drawing: text being typed keeps its own. */
  const isForDrawing = ({ target, currentTarget }: ClipboardEvent<HTMLDivElement>) =>
    !isTrying &&
    target instanceof Node &&
    currentTarget.contains(target) &&
    !isEditableFocused(target);
  const onCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!isForDrawing(event)) return;
    const isCut = event.type === "cut";
    if (isCut && !canChangeSelected) return;
    const copied = copySelected(isCut);
    if (copied === null) return;
    event.preventDefault();
    // It could not be pasted in one change.
    if (isCut && copied.elements.length > DESIGN_LIMITS.operations) return sayTooMuch();
    remember(copied);
    event.clipboardData.setData(DESIGN_CLIPBOARD, writeCopied(copied));
    event.clipboardData.setData("text/plain", textOfCopied(copied));
    if (isCut) deleteSelected();
  };
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!isForDrawing(event)) return;
    const copied = readCopied(event.clipboardData.getData(DESIGN_CLIPBOARD));
    if (copied === null) {
      if (images.pasteFrom(event)) event.preventDefault();
      return;
    }
    event.preventDefault();
    paste(copied);
  };
  const write: DesignCanvasProps["onWrite"] = ({ holder, id, props, revision, text, isKept }) => {
    if (tree === null || !canEdit) return;
    // A note without a word is still a sheet on the drawing.
    const isEmpty = text.trim() === "" && !isDesignNote({ type: "text", props });
    if (id === null) {
      if (isEmpty) return;
      const newId = randomUUID();
      // A frame deleted while the text was typed does not take the text along.
      const into = tree.nodes.has(holder) ? holder : tree.page;
      change(createIn(tree, into, newId, "text", typedText(props, text)));
      if (isKept) setSelection([newId]);
      return;
    }
    const element = tree.nodes.get(id)?.element;
    if (element === undefined || text === textOf(props)) return;
    // Emptied, it goes, unless someone changed it since it was opened. One in a copy only says nothing.
    const isGone = isEmpty && readCopyPart(id) === null;
    change(
      isGone
        ? [...leftWhere(tree, (each) => each === id), deleteOf(element, revision)]
        : retype(tree, id, props, isEmpty ? "" : text),
    );
  };

  const pageActions: DesignPageActions = {
    onShow: (next) => {
      showPage(next.id);
      setSelection([]);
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
      showPage(id);
      setSelection([]);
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
      if (page?.id === id && neighbour !== undefined) showPage(neighbour.id);
      // What it held when the question was asked: a change since then keeps the page.
      send([deleteOf(leaving, file.revision)]);
    },
  };

  const tracks = tree === null ? [] : tracksOf(tree);
  /** The bot can be asked about the tracks, while the hands are on nothing else. */
  const isAsking =
    tracks.length > 0 &&
    canEdit &&
    messages?.canPointAt === true &&
    reviewBar === null &&
    crop.open === null &&
    (tool === "select" || tool === "hand") &&
    pen.state === null;
  const screens = tree === null ? [] : screensOf(tree).map(({ element }) => element);
  const start = startScreen(page ?? undefined, screens);
  /** What the page holds that the selected element is in, when a tap on that one may open a screen. */
  const around =
    tree === null || selected === null || copyPart !== null
      ? null
      : topOf(tree, selected.element.id);
  const isInFrame = around !== null && tree?.nodes.get(around)?.element.type === "frame";
  const openable = isInFrame ? screens.filter(({ id }) => id !== around) : [];
  // It may have been moved into the screen that it opens.
  const linkedTo = selected === null ? undefined : designLinkOf(selected.element.props)?.to;
  const isScreen = screens.some(({ id }) => id === selected?.element.id);
  const linkFields =
    selected === null || copyPart !== null ? null : (
      <>
        {isInFrame || linkedTo !== undefined ? (
          <DesignLinkFields
            element={selected.element}
            screens={screens.filter(({ id }) => id !== around || id === linkedTo)}
            // The screen after its own, as they were drawn.
            next={openable[screens.findIndex(({ id }) => id === around)] ?? openable[0]}
            disabled={!canSetSelected}
            onSet={setSettings}
          />
        ) : null}
        {isScreen && screens.length > 1 ? (
          <DesignStartField
            isStart={start?.id === selected.element.id}
            disabled={!canEdit}
            onChoose={() => {
              if (page !== null) send([updateOf(page, { start: selected.element.id })]);
            }}
          />
        ) : null}
      </>
    );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isTrying) return;
    const { target, currentTarget } = event;
    // Popups are portals: React hands over their keys too. What they changed is undone from there.
    const isInPopup = !(target instanceof Node) || !currentTarget.contains(target);
    if (event.defaultPrevented || isEditableFocused(target)) return;
    if (!isInPopup && crop.open?.onKey(event) === true) return;
    const { altKey, ctrlKey, metaKey } = event;
    // Many keyboards write [ and ] with AltGr or Option.
    const isTyped = event.getModifierState("AltGraph") || (altKey && !ctrlKey && !metaKey);
    const isChord = (ctrlKey || metaKey) && !isTyped;
    if (isInPopup && !isChord) return;
    const run = isInPopup
      ? turnAction(event)
      : isChord
        ? chordAction(event)
        : isTyped
          ? stackAction(event)
          : keyAction(event);
    if (run === null) return;
    event.preventDefault();
    event.stopPropagation();
    run();
  };
  const turnAction = ({ key, shiftKey, altKey }: KeyboardEvent): (() => void) | null => {
    const pressed = altKey ? "" : key.toLowerCase();
    if (pressed === "z") return () => turn(shiftKey ? "redo" : "undo");
    return pressed === "y" && !shiftKey ? () => turn("redo") : null;
  };
  const chordAction = (event: KeyboardEvent): (() => void) | null => {
    const { key, code, shiftKey, altKey, repeat } = event;
    const pressed = key.toLowerCase();
    // With Option, a Mac writes another letter.
    if (altKey) {
      if (shiftKey) return null;
      if (pressed === "g" || code === "KeyG") return once(repeat, () => actions.onHold("frame"));
      if (pressed === "k" || code === "KeyK") {
        const { onMakeComponent } = actions;
        return onMakeComponent && once(repeat, onMakeComponent);
      }
      const isMask = knowsMasks && (pressed === "m" || code === "KeyM");
      return isMask ? once(repeat, actions.onMask) : null;
    }
    const turning = turnAction(event);
    if (turning !== null) return turning;
    if (shiftKey) {
      if (pressed === "g") return once(repeat, actions.onUngroup);
      if (pressed === "l") return once(repeat, () => actions.onToggle("locked"));
      return pressed === "h" ? once(repeat, () => actions.onToggle("hidden")) : null;
    }
    if (pressed === "g") return once(repeat, () => actions.onHold("group"));
    if (pressed === "d") return once(repeat, actions.onDuplicate);
    return pressed === "a"
      ? () => setSelection(tree === null ? [] : allBeside(tree, selectedIds))
      : null;
  };
  const stackAction = ({ key }: KeyboardEvent): (() => void) | null => {
    if (key === "]") return () => actions.onStack("front");
    return key === "[" ? () => actions.onStack("back") : null;
  };
  const keyAction = (event: KeyboardEvent): (() => void) | null => {
    const { code, key, shiftKey } = event;
    if (shiftKey && code === "Digit0") return () => zoomTo(1);
    if (shiftKey && code === "Digit1") return showAll;
    if (shiftKey && code === "Digit2") return showSelected;
    if (key === "+" || key === "=") return () => zoomBy(1);
    if (key === "-") return () => zoomBy(-1);
    // On a button, it presses the button.
    if (key === "Enter" && event.target !== canvas.current) return null;
    const penAction = pen.keyAction(key);
    if (penAction !== null) return penAction;
    if (key === "Enter") {
      return selected?.element.type === "path" ? () => pen.enter(selected.element.id) : null;
    }
    if (key === "Delete" || key === "Backspace") return canChangeSelected ? deleteSelected : null;
    if (key === "Escape") {
      if (tool !== "select") return () => setTool("select");
      if (isAdding) return () => setIsAdding(false);
      return selectedIds.length === 0 ? null : () => setSelection([]);
    }
    const stacked = stackAction(event);
    if (stacked !== null) return stacked;
    const found = KEYS.find(
      (each) => each.key === key.toLowerCase() && (each.shift ?? false) === shiftKey,
    );
    if (found === undefined) return null;
    return () => {
      chooseTool(found.tool);
      // Without a pointer, the element is the selected one.
      if (found.tool !== "comment" || tree === null || selected === null) return;
      onPoint(
        copyOf(selected.element.id),
        pointOfShare(outlinePlace(tree, selected), { x: 1, y: 0 }),
      );
    };
  };

  const arranged = { tree: tree!, ids: selectedIds, disabled: !canChangeSelected };
  const fieldsOf = (placeOnDrawing?: (id: string) => ReactNode) =>
    tree === null || chosen.length === 0 ? null : (
      <div className="flex flex-col gap-3">
        {selected !== null && (copyPart !== null || isDesignCopy(selected.element)) ? (
          <DesignCopyFields
            tree={tree}
            node={selected}
            isPart={copyPart !== null}
            disabled={!canSetSelected}
            actions={copyActions}
            onChange={change}
          />
        ) : null}
        {component === null ? null : (
          <DesignStatesFields
            states={statesOf(saved, component)}
            disabled={!canSetSelected}
            onAdd={() => addStateTo(component)}
            onRename={(state, name) => send([updateOf(state, { name })])}
            onDelete={(state) => remove([state.id])}
          />
        )}
        {linkFields}
        {copyPart === null ? <DesignAlignFields {...arranged} onChange={changeTogether} /> : null}
        {isDrawnToScale(chosen) ? (
          <DesignBoxFields {...arranged} onChange={changeTogether} />
        ) : null}
        {knowsCombinations && copyPart === null ? (
          <CombineFields
            tree={tree}
            ids={selectedIds}
            selected={selected}
            revision={revision}
            disabled={!canChangeSelected}
            onChange={changeTogether}
            onSelect={(id) => setSelection([id])}
          />
        ) : null}
        {knowsMasks && copyPart === null ? (
          <MaskFields
            tree={tree}
            ids={selectedIds}
            selected={selected}
            disabled={!canChangeSelected}
            onTurn={actions.onMask}
          />
        ) : null}
        {selected?.element.type === "path" && copyPart === null ? (
          <PenFields
            pen={pen}
            disabled={!canChangeSelected}
            onEnter={() => {
              pen.enter(selected.element.id);
              focusCanvas();
            }}
          />
        ) : null}
        {/* Colors and effects are those of one element: several show none, so none changes unseen. */}
        {selected === null ? null : (
          <DesignElementFields
            tree={tree}
            node={selected}
            saved={whole.get(selected.element.id) ?? selected.element}
            disabled={!canSetSelected}
            onChange={change}
            onPreview={(props) =>
              setPreview(props === null ? undefined : { id: selected.element.id, props })
            }
            onSet={setSettings}
            fileColors={fileColors}
            onOpenFill={(id) =>
              setOpenFill(id === null ? undefined : { element: selected.element.id, id })
            }
            // Nothing in a copy has handles.
            placeOnDrawing={copyPart === null ? placeOnDrawing : undefined}
            images={images.fields}
            onFont={writeWithFont}
            hasNotes={hasNotes}
          />
        )}
      </div>
    );
  const severalText = gt`${plural({ count: chosen.length }, { one: part`${{ count: chosen.length }} element`, other: part`${{ count: chosen.length }} elements` })}`;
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
          onChange={change}
        />
      ),
  };
  const leftPanel = (
    <LeftPanel
      isInLibrary={isInLibrary}
      onChoose={setIsInLibrary}
      library={
        library === null || page === null ? null : (
          <DesignLibraryPanel
            disabled={!canEdit}
            revision={revision}
            fileColors={fileColors}
            onPreview={(id, props) => setPreview(props === null ? undefined : { id, props })}
            onChange={change}
            components={
              hasComponents ? (
                <LibraryComponents
                  elements={saved}
                  source={source}
                  disabled={!canEdit}
                  onInsert={(id) => insert(id, null)}
                />
              ) : null
            }
          />
        )
      }
    >
      <DesignPages {...pagesProps} />
    </LeftPanel>
  );
  return (
    <DesignLibraryContext value={library}>
      <div
        data-design-panel
        className="@container/design relative flex min-h-0 flex-1 flex-col"
        data-owns-undo
        data-own-shortcuts={OWN_SHORTCUTS}
        onKeyDown={onKeyDown}
        onCopy={onCopy}
        onCut={onCopy}
        onPaste={onPaste}
      >
        <header
          inert={isTrying}
          // Closer together in a side panel, where only the name of the page may be cut short.
          className="flex h-11 shrink-0 items-center gap-1 border-border border-y px-2 @max-[22.5rem]/design:gap-0 @max-[22.5rem]/design:[&>button]:min-w-6.5 @max-[22.5rem]/design:[&>button]:shrink @max-[22.5rem]/design:[&>button]:px-1"
        >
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
                {leftPanel}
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
              actions={actions}
              isAdding={isAdding}
              onAdding={(next) => {
                setIsAdding(next);
                if (next) setTool("select");
              }}
              focusAfter={canvas}
            />
          )}
          <ZoomMenu
            camera={camera}
            hasSelection={chosen.length > 0}
            onZoomBy={zoomBy}
            onZoomTo={zoomTo}
            onShowAll={showAll}
            onShowSelected={showSelected}
            focusAfter={canvas}
          />
          <DesignExportButton
            tree={tree}
            nodes={chosen}
            // The side panel has it already, where there is one.
            className={panel === undefined ? "@min-[60rem]/design:hidden" : undefined}
          />
          {history?.button}
          <Button
            size="sm"
            variant="ghost-muted"
            disabled={start === undefined}
            aria-label={gt({ context: "goes through the screens of a design" })`Try`}
            onClick={() => setTriedPage(tree?.page ?? null)}
          >
            <PlayIcon />
            <span className="@max-[34rem]/design:hidden">
              <T context="goes through the screens of a design">Try</T>
            </span>
          </Button>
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
          inert={isTrying}
          className={cn(
            "flex min-h-0 flex-1",
            panel !== undefined && "flex-col @min-[40rem]/design:flex-row",
          )}
        >
          <aside className="@min-[60rem]/design:flex hidden w-58 shrink-0 flex-col border-border border-e">
            {leftPanel}
          </aside>
          <div
            className="relative min-h-0 min-w-0 flex-1 bg-sidebar-control-surface dark:bg-sidebar/50"
            {...dropProps}
            onPointerDownCapture={() => setIsPressed(true)}
            onPointerUpCapture={() => setIsPressed(false)}
            onPointerCancelCapture={() => setIsPressed(false)}
          >
            {history?.banner}
            <DesignCanvas
              key={page?.id ?? "loading"}
              ref={canvas}
              camera={page === null ? null : camera}
              elements={elements}
              tree={tree}
              revision={file?.revision ?? 0}
              selectedIds={selectedIds}
              isAdding={isAdding}
              tool={isLooking ? "look" : crop.open === null ? tool : "hand"}
              crop={crop.open}
              onOpenImage={crop.start}
              canEdit={canEdit}
              canAttach={hasNotes}
              size={size}
              onResize={setSize}
              onSelect={(ids) => {
                setSelection(ids);
                setOpenFill(undefined);
                pen.release();
              }}
              onChange={change}
              onMenu={(event) => {
                const { clientX, clientY, currentTarget } = event;
                const around = currentTarget.querySelector("[data-design-selection]");
                // A key has no place of its own: the menu opens by what is selected.
                const isByKey = contextMenuSourceOf(event) === "keyboard";
                setMenuAt(
                  isByKey && around !== null
                    ? around
                    : { getBoundingClientRect: () => new DOMRect(clientX, clientY) },
                );
              }}
              onDrawn={() => setTool("select")}
              onWrite={write}
              onWriting={setIsWriting}
              frameName={frameName}
              gradientId={openFill?.id ?? null}
              pen={pen}
              pencil={{ width: pencilWidth, isRound: knowsMasks }}
              onPoint={(id, point) => onPoint(id && copyOf(id), point)}
              renderPins={(drawnTree) => (
                <>
                  <TrackMarks
                    tree={drawnTree}
                    onKeep={
                      tree === null || !canEdit || isCommenting || pen.state !== null
                        ? null
                        : (id) => {
                            sendDeletion(keepTrack(tree, id, revision));
                            focusCanvas();
                          }
                    }
                  />
                  {isCommenting || pen.state !== null ? null : (
                    <LinkMarks
                      tree={drawnTree}
                      start={start?.id ?? null}
                      isStartChosen={start !== undefined && start.id === page?.props.start}
                      linkable={
                        tool === "select" && canChangeSelected && openable.length > 0
                          ? (selected?.element.id ?? null)
                          : null
                      }
                      camera={camera}
                      canvas={canvas}
                      onLink={(to) => setSettings({ link: { to } })}
                    />
                  )}
                  {renderPins?.(drawnTree)}
                </>
              )}
              renderSize={({ width, height, count, isLine, isStill }) => {
                // While a hand changes it, only its numbers say how large it gets.
                const followed =
                  isStill && selected !== null && tree !== null
                    ? followedSides(tree, selected.element)
                    : null;
                const size = isLine
                  ? sizeText.length(width)
                  : `${followed?.width ?? sizeText.length(width)} × ${followed?.height ?? sizeText.length(height)}`;
                const text = count > 1 ? gt`${{ elements: severalText }}, ${{ size }}` : size;
                const label = <span className={DESIGN_SIZE_CLASS}>{text}</span>;
                // Settings that are open stay so while a handle of their gradient is dragged.
                return chosen.length === 0 || (!isStill && !isBubbleOpen) ? (
                  label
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
                      {label}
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
                              if (selected !== null)
                                setOpenFill({ element: selected.element.id, id });
                            }}
                          >
                            <T>Place on the drawing</T>
                          </Button>
                        </div>
                      ))}
                    </PopoverPopup>
                  </Popover>
                );
              }}
            />
            {images.status}
            <DesignContextMenu
              at={menuAt}
              actions={actions}
              onClose={() => setMenuAt(null)}
              focusAfter={canvas}
            />
            <p role="status" className="sr-only">
              {chosen.length > 1 ? gt`Selected: ${{ elements: severalText }}` : null}
            </p>
            <DesignWelcome
              environmentId={environmentId}
              elements={elements}
              isLoaded={page !== null}
              canEdit={canEdit}
              isPageEmpty={top.length === 0 && !isLooking}
              isDrawing={tool !== "select" && tool !== "hand" && !isCommenting}
              canvas={canvas}
            />
            {isPast ? null : reminder}
            <div className="@container/tools pointer-events-none absolute inset-x-2 bottom-4 flex flex-col items-center gap-2">
              {isAdding && canEdit ? (
                <div className="popup-surface pointer-events-auto flex items-center gap-2 rounded-xl py-1 ps-3 pe-1 text-xs">
                  <T>Tap each element to select</T>
                  <Button size="xs" variant="ghost" onClick={() => setIsAdding(false)}>
                    <T context="ends the selection of several elements">Done</T>
                  </Button>
                </div>
              ) : null}
              {isAsking && file !== null && page !== null && messages !== undefined ? (
                <TrackRequestField
                  environmentId={environmentId}
                  pageId={page.id}
                  messages={messages}
                  ids={tracks.map(({ element }) => element.id)}
                  elements={file.elements}
                />
              ) : null}
              {crop.open === null && canEdit && (tool === "pen" || pen.state !== null) ? (
                <PenBar pen={pen} onUsed={focusCanvas} />
              ) : null}
              {crop.open === null && canEdit && tool === "pencil" ? (
                <PencilBar
                  width={pencilWidth}
                  onWidth={setPencilWidth}
                  onLeave={() => chooseTool("select")}
                  onUsed={focusCanvas}
                />
              ) : null}
              {crop.open !== null ? (
                crop.open.bar
              ) : isPast ? null : reviewBar !== null ? (
                reviewBar
              ) : noChange !== null ? (
                <p className="popup-surface rounded-xl px-3 py-2 text-center text-muted-foreground text-xs">
                  {noChange}
                </p>
              ) : (
                <div
                  role="toolbar"
                  aria-label={gt`Tools`}
                  // Closer together on a small phone or in a side panel, where every tool still has to fit.
                  className="popup-surface pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-xl p-1 @max-[30rem]/tools:gap-0.5 @max-[30rem]/tools:[&>[data-slot=separator]]:mx-0 @max-[30rem]/tools:[&>button]:w-8 @max-[30rem]/tools:[&>button[aria-haspopup]]:w-6 @max-[21.5rem]/tools:gap-0 @max-[21.5rem]/tools:[&>button]:w-7"
                >
                  <ToolButton
                    icon={MousePointer2Icon}
                    label={gt({ context: "design tool" })`Select`}
                    shortcut="V"
                    active={tool === "select"}
                    onClick={() => chooseTool("select")}
                  />
                  {/* A finger or a wheel moves the page without it. */}
                  {hasRoomFor(HAND_ROOM) ? (
                    <ToolButton
                      icon={HandIcon}
                      label={gt({ context: "design tool, moves the canvas" })`Hand`}
                      shortcut="H"
                      active={tool === "hand"}
                      onClick={() => chooseTool("hand")}
                    />
                  ) : null}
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
                  <PenTools
                    tool={tool}
                    isOneButton={!hasRoomFor(PENS_ROOM)}
                    disabled={!canEdit}
                    onChoose={chooseTool}
                  />
                  <ToolButton
                    icon={TypeIcon}
                    label={gt({ context: "design tool, writes on the canvas" })`Text`}
                    shortcut="T"
                    active={tool === "text"}
                    disabled={!canEdit}
                    onClick={() => chooseTool("text")}
                  />
                  {hasNotes ? (
                    <ToolButton
                      icon={NOTE.icon}
                      label={translated(NOTE.label)}
                      shortcut="N"
                      active={tool === "note"}
                      disabled={!canEdit}
                      onClick={() => chooseTool("note")}
                    />
                  ) : null}
                  {images.tool}
                  {hasCommentTool ? (
                    <>
                      <Separator orientation="vertical" className="mx-1 h-5" />
                      <ToolButton
                        icon={MessageSquarePlusIcon}
                        label={gt({ context: "design tool, leaves a note on an element" })`Comment`}
                        shortcut="C"
                        active={isCommenting}
                        disabled={!canComment}
                        onClick={() => chooseTool("comment")}
                      />
                    </>
                  ) : null}
                </div>
              )}
            </div>
          </div>
          {panel ?? (
            <aside className="@min-[60rem]/design:block hidden w-65 shrink-0 overflow-y-auto border-border border-s">
              {chosen.length === 0 ? (
                <NewFrameChoices disabled={!canEdit} onChoose={chooseFrame} />
              ) : (
                <>
                  {selected === null ? (
                    <section aria-label={severalText} className="flex flex-col gap-3 p-4">
                      <h2 className="flex items-center gap-2 font-medium text-sm">
                        <ShapesIcon className="size-4 text-muted-foreground" />
                        {severalText}
                      </h2>
                      {fieldsOf()}
                    </section>
                  ) : (
                    <SelectedElement
                      element={selected.element}
                      menu={
                        copy !== undefined && isDesignCopy(copy) ? (
                          <DesignCopyMenu disabled={!canSetSelected} actions={copyActions} />
                        ) : null
                      }
                    >
                      {fieldsOf()}
                    </SelectedElement>
                  )}
                  <DesignExport tree={tree} nodes={chosen} />
                </>
              )}
            </aside>
          )}
        </div>
        {!isTrying || page === null ? null : (
          <DesignTrial
            key={page.id}
            tree={tree}
            page={page}
            source={source}
            onQuit={() => {
              // The canvas takes the keys again once it is no longer inert.
              flushSync(() => setTriedPage(null));
              focusCanvas();
            }}
          />
        )}
        {losing === null ? null : (
          <LostStatesDialog
            // Each question starts with a choice of its own.
            key={losing.lost.others.map(({ id }) => id).join(" ")}
            lost={losing.lost}
            onCancel={() => setLosing(null)}
            onConfirm={(instead) => {
              setLosing(null);
              removeLosing(instead);
            }}
          />
        )}
      </div>
    </DesignLibraryContext>
  );
}

/** The pages with what they hold, or what is saved for all of them. */
function LeftPanel({
  isInLibrary,
  onChoose,
  library,
  children,
}: {
  readonly isInLibrary: boolean;
  readonly onChoose: (isInLibrary: boolean) => void;
  /** Null for a server that saves nothing. */
  readonly library: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  if (library === null) return children;
  return (
    <>
      <div className="shrink-0 px-2 pt-2">
        <ToggleGroup<"layers" | "library">
          aria-label={gt`Left panel`}
          className="w-full *:flex-1"
          value={[isInLibrary ? "library" : "layers"]}
          onValueChange={([next]) => {
            if (next !== undefined) onChoose(next === "library");
          }}
        >
          <Toggle value="layers">
            <T context="what a page of a design holds">Layers</T>
          </Toggle>
          <Toggle value="library">
            <T context="the colors and text styles saved for a design">Library</T>
          </Toggle>
        </ToggleGroup>
      </div>
      {isInLibrary ? library : children}
    </>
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

/** A key that is held does it once. */
const once = (isRepeated: boolean, run: () => void) => (isRepeated ? () => undefined : run);

/** What is selected, in the side panel. */
function SelectedElement({
  element,
  menu,
  children,
}: {
  readonly element: DesignElement;
  readonly menu: ReactNode;
  readonly children: ReactNode;
}) {
  const messages = useMessages();
  const { icon, label } = elementKind(element);
  return (
    <section aria-label={messages(label)} className="flex flex-col gap-3 p-4">
      <h2 className="flex items-center gap-2 font-medium text-sm">
        {createElement(element.type === "frame" ? frameIcon(element) : icon, {
          className: "size-4 text-muted-foreground",
        })}
        <span className="min-w-0 flex-1 truncate">
          {/* A copy goes by the name of its component, unless it has one of its own. */}
          {(isDesignCopy(element) ? layerName(element) : null) ?? messages(label)}
        </span>
        {menu}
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
        render={
          <Button
            size="sm"
            variant="ghost-muted"
            className="shrink-0!"
            aria-label={gt`Zoom, ${{ zoom: text }}`}
          />
        }
      >
        <span className="min-w-13 text-end tabular-nums @max-[22.5rem]/design:min-w-11">
          {text}
        </span>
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
