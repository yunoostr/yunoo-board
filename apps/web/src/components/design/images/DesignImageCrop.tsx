import type { DesignOperation } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";

import type { DesignCameraStore } from "../designCameras";
import { placeSized } from "../designChanges";
import { type DesignHandle, type DesignPlace, minus, turned } from "../designGeometry";
import { placedOnScreen } from "../DesignSelection";
import { type DesignTree, placeOf } from "../designTree";
import type { DesignPoint, DesignRect } from "../designView";
import { useDesignSize } from "../useDesignSize";
import { cropSetting, draggedPart, partOfRatio, placeOfPart, seenPart } from "./imageCrop";
import { type DesignImageFile, useImageFile } from "./imageStore";
import {
  adjustFilter,
  cropOf,
  type DesignImageLayout,
  fitOf,
  imageLayout,
  WHOLE_IMAGE,
} from "./imageLayout";

const RATIOS = ["free", "1:1", "4:3", "16:9", "A4"] as const;
type Ratio = (typeof RATIOS)[number];
const VALUES = { "1:1": 1, "4:3": 4 / 3, "16:9": 16 / 9, A4: 210 / 297 } as const;

interface Cropping {
  readonly id: string;
  /** Another image under the same frame starts over. */
  readonly asset: string;
  /** In shares of the image. */
  readonly part: DesignRect;
  readonly ratio: Ratio;
}

/** Cutting an image on the drawing: what is shown there meanwhile, and what is kept at the end. */
export function useImageCrop({
  tree,
  selectedId,
  canEdit,
  camera,
  onChange,
  onDone,
}: {
  readonly tree: DesignTree | null;
  /** Null for none, or several. */
  readonly selectedId: string | null;
  readonly canEdit: boolean;
  readonly camera: DesignCameraStore | null;
  readonly onChange: (operations: ReadonlyArray<DesignOperation>) => void;
  /** Kept or given up. */
  readonly onDone: () => void;
}) {
  const [cropping, setCropping] = useState<Cropping | null>(null);
  const node = tree?.nodes.get(selectedId ?? "");
  const props = node?.element.type === "image" ? node.element.props : null;
  const asset = typeof props?.asset === "string" ? props.asset : null;
  const file = useImageFile(asset ?? "");
  const isOpen =
    canEdit && cropping !== null && cropping.id === selectedId && cropping.asset === asset;
  if (cropping !== null && !isOpen) setCropping(null);

  const layout =
    node === undefined || props === null || file === null
      ? null
      : imageLayout(file.size, node.box, fitOf(props.fit), cropOf(props.crop));
  const start = () => {
    // Asked again while it is open, it keeps what the hand did so far.
    if (isOpen || !canEdit || selectedId === null || asset === null) return;
    if (node === undefined || layout === null) return;
    setCropping({ id: selectedId, asset, part: seenPart(layout, node.box), ratio: "free" });
  };
  const stop = () => {
    setCropping(null);
    onDone();
  };
  if (!isOpen || tree === null || node === undefined || layout === null || file === null) {
    return { start, open: null };
  }

  const { part, ratio } = cropping;
  const place = placeOf(tree, node);
  // A sheet of paper stands or lies as what is there now does.
  const valueOf = (next: Exclude<Ratio, "free">) => {
    const isLying = part.width * layout.whole.width > part.height * layout.whole.height;
    return next === "A4" && isLying ? 1 / VALUES.A4 : VALUES[next];
  };
  const keep = () => {
    const to = placeOfPart(place, layout, part);
    onChange(
      placeSized(
        tree,
        node.element.id,
        { from: place, to, grow: "none" },
        {
          crop: cropSetting(part),
        },
      ),
    );
    stop();
  };
  /** Returns whether the key was for the crop: no other shortcut acts on the drawing meanwhile. */
  const onKey = (event: KeyboardEvent) => {
    const { key, target } = event;
    if (key === "Escape") stop();
    else if (key === "Enter" && !(target instanceof HTMLButtonElement)) keep();
    else return !["+", "=", "-", " ", "Tab", "Enter", "Shift"].includes(key);
    event.preventDefault();
    event.stopPropagation();
    return true;
  };
  return {
    start,
    open: {
      id: node.element.id,
      onKey,
      overlay: (
        <CropFrame
          file={file}
          filter={adjustFilter(node.element.props.adjust)}
          layout={layout}
          place={place}
          part={part}
          // As it is now, not as it was chosen: a sheet of paper may have been put on its side.
          ratio={
            ratio === "free"
              ? null
              : (part.width * layout.whole.width) / (part.height * layout.whole.height)
          }
          zoomOf={() => camera?.get()?.zoom ?? 1}
          onPart={(next) => setCropping({ ...cropping, part: next })}
        />
      ),
      bar: (
        <CropBar
          ratio={ratio}
          onRatio={(next) =>
            setCropping({
              ...cropping,
              ratio: next,
              part: next === "free" ? part : partOfRatio(part, layout.whole, valueOf(next)),
            })
          }
          onCancel={stop}
          onKeep={keep}
        />
      ),
    },
  };
}

const CORNERS: ReadonlyArray<DesignHandle> = [
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
];
const SIDES: ReadonlyArray<DesignHandle> = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];
const percent = (share: number) => `${share * 100}%`;
const at = (side: -1 | 0 | 1) => percent((side + 1) / 2);

/** The whole image, dimmed, with the part that stays in a frame that a hand moves and sizes. */
function CropFrame({
  file,
  filter,
  layout,
  place,
  part,
  ratio,
  zoomOf,
  onPart,
}: {
  readonly file: DesignImageFile;
  readonly filter: string | undefined;
  readonly layout: DesignImageLayout;
  readonly place: DesignPlace;
  readonly part: DesignRect;
  readonly ratio: number | null;
  readonly zoomOf: () => number;
  readonly onPart: (part: DesignRect) => void;
}) {
  const gt = useGT();
  const sizeText = useDesignSize();
  const drag = useRef<{
    readonly pointer: number;
    readonly handle: DesignHandle;
    readonly from: DesignPoint;
    readonly part: DesignRect;
  } | null>(null);
  const { whole } = layout;
  const right = 1 - part.x - part.width;
  const bottom = 1 - part.y - part.height;
  const picture = {
    backgroundImage: `url("${file.url}")`,
    backgroundSize: "100% 100%",
    ...(filter !== undefined && { filter }),
  };
  const grip = (handle: DesignHandle) => ({
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || drag.current !== null) return;
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      const from = { x: event.clientX, y: event.clientY };
      drag.current = { pointer: event.pointerId, handle, from, part };
    },
  });
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (held === null || held.pointer !== event.pointerId) return;
    const moved = minus({ x: event.clientX, y: event.clientY }, held.from);
    const zoom = zoomOf();
    const by = turned({ x: moved.x / zoom, y: moved.y / zoom }, -place.angle);
    onPart(draggedPart(held.part, whole, held.handle, by, ratio));
  };
  const letGo = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  };
  const size = { width: part.width * whole.width, height: part.height * whole.height };
  return (
    <div
      data-design-control
      data-design-crop
      className="absolute"
      style={placedOnScreen(placeOfPart(place, layout, WHOLE_IMAGE))}
      onPointerMove={onPointerMove}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
    >
      <div className="absolute inset-0 opacity-35" style={picture} />
      <div className="absolute inset-0 border border-foreground/50 border-dashed" />
      <div
        className="absolute inset-0"
        style={{
          ...picture,
          clipPath: `inset(${[part.y, right, bottom, part.x].map(percent).join(" ")})`,
        }}
      />
      <div
        role="group"
        aria-label={gt`The part of the image that stays`}
        className="absolute cursor-move touch-none outline-2 outline-primary"
        style={{
          left: percent(part.x),
          top: percent(part.y),
          width: percent(part.width),
          height: percent(part.height),
        }}
        {...grip({ x: 0, y: 0 })}
      >
        {[1, 2].map((third) => (
          <div key={third} className="pointer-events-none">
            <div
              className="absolute inset-y-0 w-px bg-white/60"
              style={{ left: percent(third / 3) }}
            />
            <div
              className="absolute inset-x-0 h-px bg-white/60"
              style={{ top: percent(third / 3) }}
            />
          </div>
        ))}
        {[...(ratio === null ? SIDES : []), ...CORNERS].map((handle) => {
          const isCorner = handle.x !== 0 && handle.y !== 0;
          return (
            <div
              key={`${handle.x},${handle.y}`}
              data-design-crop-grip={`${handle.x},${handle.y}`}
              className={cn(
                "absolute touch-none -translate-1/2 after:absolute after:-inset-2 pointer-coarse:after:-inset-4",
                isCorner && "size-2.5 rounded-xs border border-primary bg-white",
                handle.y === 0 && "h-full w-1",
                handle.x === 0 && "h-1 w-full",
                handle.y === 0
                  ? "cursor-ew-resize"
                  : handle.x === 0
                    ? "cursor-ns-resize"
                    : handle.x === handle.y
                      ? "cursor-nwse-resize"
                      : "cursor-nesw-resize",
              )}
              style={{ left: at(handle.x), top: at(handle.y) }}
              {...grip(handle)}
            />
          );
        })}
        <span className="-translate-x-1/2 pointer-events-none absolute top-full left-1/2 mt-3 whitespace-nowrap rounded-md bg-primary px-1.5 py-0.5 font-medium text-2xs text-primary-foreground tabular-nums">
          {sizeText.size({ width: Math.round(size.width), height: Math.round(size.height) })}
        </span>
      </div>
    </div>
  );
}

function CropBar({
  ratio,
  onRatio,
  onCancel,
  onKeep,
}: {
  readonly ratio: Ratio;
  readonly onRatio: (ratio: Ratio) => void;
  readonly onCancel: () => void;
  readonly onKeep: () => void;
}): ReactNode {
  const gt = useGT();
  return (
    <div
      role="toolbar"
      aria-label={gt`Crop the image`}
      className="popup-surface pointer-events-auto flex flex-wrap items-center justify-center gap-2 rounded-xl p-1"
    >
      <ToggleGroup<Ratio>
        aria-label={gt`Shape of the part that stays`}
        value={[ratio]}
        onValueChange={([next]) => {
          if (next !== undefined) onRatio(next);
        }}
      >
        {RATIOS.map((each) => (
          <Toggle key={each} value={each}>
            {each === "free" ? <T context="any shape, for cropping an image">Free</T> : each}
          </Toggle>
        ))}
      </ToggleGroup>
      <div className="flex items-center gap-1">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button size="sm" onClick={onKeep}>
          <T context="cuts the edges of an image">Crop</T>
        </Button>
      </div>
    </div>
  );
}
