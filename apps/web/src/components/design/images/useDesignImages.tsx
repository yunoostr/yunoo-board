/**
 * Bringing images into a design: chosen, dropped, pasted, or named by a copy from another one, which
 * brings its fonts the same way.
 */
import {
  DESIGN_IMAGE_LIMITS,
  type DesignElement,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import * as Result from "effect/Result";
import { part, plural, T, useGT } from "gt-react";
import { ImageIcon } from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Spinner } from "~/components/ui/spinner";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useEnvironment } from "~/state/environments";

import type { DesignCameraStore } from "../designCameras";
import { updateOf } from "../designChanges";
import type { CopiedDesign } from "../designClipboard";
import { ToolButton } from "../DesignShapeTools";
import { type DesignNode, type DesignTree, designTree, outlinePlace } from "../designTree";
import { type DesignPoint, type DesignSize, pointAt } from "../designView";
import { nameOfImage, type PlacedImage, placeImages, STEP } from "./imageChanges";
import { assetsIn, type DesignImageSource, useLoadedImages } from "./imageFiles";
import {
  bringImage,
  DRAWING_TYPES,
  IMAGE_TYPES,
  importImage,
  type ImportProblem,
} from "./importImage";
import {
  isSvg,
  LONGEST_SVG,
  MOST_SHAPES,
  placeSvg,
  type ReadSvg,
  readSvg,
  type SvgProblem,
} from "./pastedSvg";

export interface DesignImages {
  /** Asks for a file, and gives the element what `patch` says of it. */
  readonly chooseFor: (
    elementId: string,
    patch: (asset: string, element: DesignElement) => DesignProps,
  ) => void;
  readonly onCrop: (elementId: string) => void;
}

/** Where something goes, known before what it waits for. */
export interface DesignPagePlace {
  readonly page: string;
  readonly at: DesignPoint;
}

interface Input {
  /** Null before the server is known. */
  readonly source: DesignImageSource | null;
  readonly tree: DesignTree | null;
  /** The elements without a preview. */
  readonly saved: ReadonlyMap<string, DesignElement>;
  readonly selected: DesignNode | null;
  readonly canEdit: boolean;
  readonly camera: DesignCameraStore | null;
  readonly canvas: RefObject<HTMLDivElement | null>;
  readonly change: (operations: ReadonlyArray<DesignOperation>) => boolean;
  readonly onSelect: (ids: ReadonlyArray<string>) => void;
  /** Puts a copy down, on the page and around the point it was pasted at. */
  readonly onBrought: (copied: CopiedDesign, place?: DesignPagePlace) => void;
  readonly onCrop: (elementId: string) => void;
}

interface Placed {
  readonly operations: ReadonlyArray<DesignOperation>;
  readonly ids: ReadonlyArray<string>;
}
/** Where something goes, and how large it may be there. */
interface Spot extends DesignPagePlace {
  readonly room: DesignSize;
}
/** With the file it comes from, to say which one it was. */
type BroughtImage = PlacedImage & { readonly fileName: string };
type SaidProblem = ImportProblem | "too-late";

const megabytes = DESIGN_IMAGE_LIMITS.bytes / 1024 / 1024;
/** The share of what is seen that a new image takes at most. */
const ROOM = 0.6;
const MOST_NAMES = 3;
const hasFiles = ({ dataTransfer }: DragEvent) => dataTransfer.types.includes("Files");

export function useDesignImages(input: Input) {
  const { source, tree, canEdit, onCrop } = input;
  const gt = useGT();
  const sayProblem = useImportProblems();
  const saySvg = useSvgMessages();
  const isOffered =
    useEnvironment(source?.environmentId ?? null)?.serverConfig?.environment.capabilities
      .designImages === true;
  useLoadedImages(source, tree);
  const canAdd = isOffered && source !== null && canEdit;
  const chooser = useRef<HTMLInputElement>(null);
  /** What the chosen files are for. */
  const wanted = useRef<((files: ReadonlyArray<File>) => void) | null>(null);
  const [isOver, setIsOver] = useState(false);
  const [waiting, setWaiting] = useState(0);
  // An upload takes a while: what it adds goes in the drawing as it is by then, on its own page.
  const now = useRef(input);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- gives what ends later the drawing of its own time
  useLayoutEffect(() => {
    now.current = input;
  });

  /** `drawings` gets the text of each SVG, where there is a use for its shapes. */
  const bringIn = async (
    into: DesignImageSource,
    files: ReadonlyArray<File>,
    drawings?: Array<string>,
  ) => {
    const added: Array<BroughtImage> = [];
    const problems: Array<readonly [name: string, problem: ImportProblem]> = [];
    let wasAnimated = false;
    setWaiting((count) => count + files.length);
    for (const file of files) {
      const result = await importImage(into, file).catch(() => Result.fail(null));
      setWaiting((count) => count - 1);
      const svg =
        drawings !== undefined && Result.isFailure(result) && result.failure === "unknown-type"
          ? await file.text().catch(() => "")
          : "";
      if (isSvg(svg)) drawings?.push(svg);
      else if (Result.isFailure(result)) problems.push([file.name, result.failure]);
      else {
        const { asset, size } = result.success;
        if (result.success.wasAnimated) wasAnimated = true;
        added.push({ asset, size, name: nameOfImage(file.name), fileName: file.name });
      }
    }
    sayProblem(problems);
    if (wasAnimated) {
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: gt`An animation becomes a still image`,
          description: gt`Only its first picture is in the design.`,
        }),
      );
    }
    return added;
  };

  /** Where the middle of an image goes without a pointer: in the selected frame, or in view. */
  const middle = (): DesignPoint | null => {
    const { selected, camera, tree: shown } = now.current;
    return shown !== null && selected?.element.type === "frame"
      ? outlinePlace(shown, selected).middle
      : (camera?.get() ?? null);
  };
  /** Where something new goes, known before any wait: another page may be open after it. */
  const spotFor = (at: DesignPoint | null): Spot | null => {
    const view = input.camera?.get() ?? null;
    const place = at ?? middle();
    if (tree === null || view === null || place === null) return null;
    const seen = input.canvas.current?.getBoundingClientRect();
    const room = {
      width: ((seen?.width ?? 1000) * ROOM) / view.zoom,
      height: ((seen?.height ?? 1000) * ROOM) / view.zoom,
    };
    return { page: tree.page, at: place, room };
  };
  /** The drawing of a page as it is now. Null when nothing can be put there any more. */
  const drawingOf = (page: string): DesignTree | null => {
    const { canEdit: canStill, saved, tree: shown } = now.current;
    if (!canStill || shown === null || !saved.has(page)) return null;
    return shown.page === page ? shown : designTree(saved, page, shown.fonts);
  };
  /** Returns whether it was sent. */
  const putDown = (page: string, { operations, ids }: Placed) => {
    const { change, onSelect, tree: shown } = now.current;
    if (!change(operations)) return false;
    // Whoever went to another page is not taken away from what they do there.
    if (shown?.page === page) onSelect(ids);
    return true;
  };
  const addSvg = (text: string, spot: Spot | null) => {
    const read = readSvg(text);
    if (Result.isFailure(read)) return saySvg.problem(read.failure);
    const drawing = spot === null ? null : drawingOf(spot.page);
    if (spot === null || drawing === null) return saySvg.problem("too-late");
    const placed = placeSvg(drawing, read.success, gt`Pasted icons`, spot.at, spot.room);
    if (placed.ids.length === 0) return saySvg.problem("too-many-shapes");
    if (putDown(spot.page, placed)) {
      saySvg.changed(read.success.left + placed.left, read.success);
    }
  };
  const add = async (files: ReadonlyArray<File>, at: DesignPoint | null) => {
    if (source === null || !canAdd || files.length === 0) return;
    const spot = spotFor(at);
    const drawings: Array<string> = [];
    const images = await bringIn(source, files, drawings);
    if (images.length > 0) {
      const drawing = spot === null ? null : drawingOf(spot.page);
      if (spot === null || drawing === null) sayProblem(tooLate(images));
      else putDown(spot.page, placeImages(drawing, images, spot.at, spot.room));
    }
    drawings.forEach((text, index) => {
      // A little further each time, so none hides another.
      const by = index * STEP;
      addSvg(text, spot && { ...spot, at: { x: spot.at.x + by, y: spot.at.y + by } });
    });
  };
  const choose = (isSeveral: boolean, use: (files: ReadonlyArray<File>) => void) => {
    if (chooser.current === null || !canAdd) return;
    wanted.current = use;
    chooser.current.multiple = isSeveral;
    chooser.current.accept = isSeveral ? DRAWING_TYPES : IMAGE_TYPES;
    chooser.current.click();
  };
  const chooseFor: DesignImages["chooseFor"] = (elementId, patch) =>
    choose(false, async (files) => {
      if (source === null) return;
      const [image] = await bringIn(source, files);
      if (image === undefined) return;
      const { canEdit: canStill, saved, change } = now.current;
      const element = saved.get(elementId);
      if (!canStill || element === undefined) return sayProblem(tooLate([image]));
      change([updateOf(element, patch(image.asset, element))]);
    });

  /**
   * Puts a copy down. Another design has to give its images and fonts first, which a copy in the same one does
   * not wait for.
   */
  const paste = (copied: CopiedDesign) => {
    const { from } = copied;
    const assets = [...new Set(copied.elements.flatMap(({ props }) => assetsIn(props)))];
    const isHere =
      from === undefined ||
      source === null ||
      (from.environmentId === source.environmentId &&
        JSON.stringify(from.target) === JSON.stringify(source.target));
    if (assets.length === 0 || isHere) return input.onBrought(copied);
    const page = tree?.page;
    const at = input.camera?.get() ?? null;
    void (async () => {
      setWaiting((count) => count + 1);
      const brought = await Promise.all(assets.map((asset) => bringImage(source, from, asset)));
      setWaiting((count) => count - 1);
      const isThere = page !== undefined && at !== null && drawingOf(page) !== null;
      const isBrought = brought.every(Boolean);
      if (isBrought && isThere) return now.current.onBrought(copied, { page, at });
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`This copy could not be pasted`,
          description: isBrought
            ? gt`Where it was going was deleted, or can no longer be changed. Paste it again.`
            : from.environmentId === source.environmentId
              ? gt`Its images or fonts could not be read. Check your connection, then copy it again.`
              : gt`Its images or fonts are on another server. Add them to this design from their files.`,
        }),
      );
    })();
  };
  /** What another app copied: files, or the code of an SVG. Returns whether there was any. */
  const pasteFrom = ({ clipboardData }: ClipboardEvent) => {
    const files = [...clipboardData.files];
    const text = clipboardData.getData("text/plain");
    // Some apps copy a picture of the SVG beside its code.
    if (canEdit && isSvg(text)) addSvg(text, spotFor(null));
    else if (canAdd && files.length > 0) void add(files, null);
    else return false;
    return true;
  };

  const pointOf = ({ clientX, clientY }: DragEvent): DesignPoint | null => {
    const view = input.camera?.get() ?? null;
    const box = input.canvas.current?.getBoundingClientRect();
    if (view === null || box === undefined) return null;
    return pointAt(view, {
      x: clientX - box.left - box.width / 2,
      y: clientY - box.top - box.height / 2,
    });
  };
  /** For what is around the canvas. */
  const dropProps = {
    onDragOver: (event: DragEvent) => {
      // The composer of an empty design takes what is over it.
      if (!canAdd || !hasFiles(event) || event.defaultPrevented) return setIsOver(false);
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      setIsOver(true);
    },
    onDragLeave: ({ relatedTarget, currentTarget }: DragEvent) => {
      if (!(relatedTarget instanceof Node && currentTarget.contains(relatedTarget))) {
        setIsOver(false);
      }
    },
    onDrop: (event: DragEvent) => {
      setIsOver(false);
      if (!canAdd || !hasFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      void add([...event.dataTransfer.files], pointOf(event));
    },
  };

  const status: ReactNode = (
    <>
      <input
        ref={chooser}
        type="file"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={({ currentTarget }) => {
          const files = [...(currentTarget.files ?? [])];
          // The same file can be chosen again.
          currentTarget.value = "";
          if (files.length > 0) wanted.current?.(files);
          wanted.current = null;
        }}
      />
      {isOver && canAdd ? (
        <>
          <div className="pointer-events-none absolute inset-0 border-2 border-primary bg-primary/5" />
          <div className="popup-surface pointer-events-none absolute inset-x-4 top-4 mx-auto w-fit rounded-xl px-3 py-2 text-center text-xs">
            {gt`Drop your images here: PNG, JPEG, WebP or GIF up to ${{ size: megabytes }} MB each, or SVG.`}
          </div>
        </>
      ) : null}
      <div role="status">
        {waiting > 0 ? (
          <div className="popup-surface pointer-events-none absolute inset-x-4 top-4 mx-auto flex w-fit items-center gap-2 rounded-xl px-3 py-2 text-xs">
            <Spinner className="size-3.5" />
            <T>Adding files…</T>
          </div>
        ) : null}
      </div>
    </>
  );

  return {
    /** For the settings of an element. Null where no image can be added. */
    fields: canAdd ? ({ chooseFor, onCrop } satisfies DesignImages) : null,
    tool: isOffered ? (
      <ToolButton
        icon={ImageIcon}
        label={gt`Image, up to ${{ size: megabytes }} MB`}
        shortcut={undefined}
        active={false}
        disabled={!canAdd}
        onClick={() => choose(true, (files) => void add(files, null))}
      />
    ) : null,
    dropProps,
    status,
    paste,
    pasteFrom,
    /** Whether an image is on its way to the page it was added on. */
    isAdding: waiting > 0,
  };
}

function useSvgMessages() {
  const gt = useGT();
  const describe = (problem: SvgProblem | "too-late") => {
    switch (problem) {
      case "too-large":
        return gt`The file is too large. An SVG can be up to ${{ size: LONGEST_SVG / 1024 / 1024 }} MB.`;
      case "too-many-shapes":
        return gt`The drawing is too complex. An SVG can have up to ${{ count: MOST_SHAPES }} shapes.`;
      case "damaged":
        return gt`The file is damaged and cannot be read.`;
      case "empty":
        return gt`There is no shape to draw in it.`;
      case "too-late":
        return gt`Where it was going was deleted, or can no longer be changed. Add it again.`;
    }
  };
  return {
    problem: (problem: SvgProblem | "too-late") => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`This SVG was not added`,
          description: describe(problem),
        }),
      );
    },
    /** What is not as it was in the SVG. */
    changed: (count: number, { wasGradient, wasRound }: ReadSvg) => {
      if (count === 0 && !wasGradient && !wasRound) return;
      const straight = gt`Design draws the ends and corners of strokes straight.`;
      if (count === 0) {
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: wasGradient
              ? gt`The gradients of the SVG became plain colors`
              : gt`The strokes of the SVG are no longer rounded`,
            description: wasRound ? straight : undefined,
          }),
        );
        return;
      }
      const plain = gt`Only its shapes become layers, in plain colors: no text, image, gradient or style sheet.`;
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: gt`${plural(
            { count },
            {
              one: part`${{ count }} element of the SVG was left out`,
              other: part`${{ count }} elements of the SVG were left out`,
            },
          )}`,
          description: wasRound ? `${plain} ${straight}` : plain,
        }),
      );
    },
  };
}

/** Those that are there once nothing can be put in the drawing any more. */
const tooLate = (images: ReadonlyArray<BroughtImage>) =>
  images.map(({ fileName }) => [fileName, "too-late"] as const);

/** Says once for each thing that is wrong which files it is about. */
function useImportProblems() {
  const gt = useGT();
  const describe = (problem: SaidProblem) => {
    const pixels = DESIGN_IMAGE_LIMITS.pixels / 1_000_000;
    const side = DESIGN_IMAGE_LIMITS.side;
    const full = DESIGN_IMAGE_LIMITS.designBytes / 1024 / 1024;
    switch (problem) {
      case "too-large":
        return gt`The file is too large. An image can be up to ${{ size: megabytes }} MB.`;
      case "too-many-pixels":
        return gt`The image is too large. It can have up to ${{ pixels }} million pixels, and ${{ side }} on a side.`;
      case "unknown-type":
        return gt`This is not a PNG, JPEG, WebP or GIF image.`;
      case "damaged":
        return gt`The file is damaged and cannot be read.`;
      case "design-full":
        return gt`This design already holds ${{ size: full }} MB of files, the most it can.`;
      case "gone":
        return gt`The file is no longer there. Choose it again.`;
      case "too-late":
        return gt`Where it was going was deleted, or can no longer be changed. Add it again.`;
      case null:
        return gt`Check your connection, then try again.`;
    }
  };
  return (problems: ReadonlyArray<readonly [name: string, problem: SaidProblem]>) => {
    for (const kind of new Set(problems.map(([, problem]) => problem))) {
      const names = problems.flatMap(([name, problem]) => (problem === kind ? [name] : []));
      const shown = names.slice(0, MOST_NAMES).join(", ");
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title:
            names.length === 1
              ? gt`“${{ name: shown }}” was not added`
              : gt`${{ count: names.length }} files were not added: ${{ names: shown }}${{ more: names.length > MOST_NAMES ? "…" : "" }}`,
          description: describe(kind),
        }),
      );
    }
  };
}
