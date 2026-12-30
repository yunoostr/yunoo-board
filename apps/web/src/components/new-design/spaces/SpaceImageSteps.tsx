import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useGT } from "gt-react";
import { FolderOpenIcon, MinusIcon, PlusIcon } from "lucide-react";
import {
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { Button } from "../../ui/button";
import {
  CENTERED,
  FRAME,
  keptImage,
  MAX_ZOOM,
  moved,
  type PictureSize,
  shownSize,
  zoomed,
} from "./spaceImagePlacing";
import { SPACE_ICON_RADIUS } from "./SpaceIcon";

const TYPES = ["image/png", "image/jpeg", "image/webp"];
/** Only a small square of it is sent: this is what a browser opens without a long wait. */
const FILE_MAX_MB = 20;
const ARROW_STEP = 8;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-ARROW_STEP, 0],
  ArrowRight: [ARROW_STEP, 0],
  ArrowUp: [0, -ARROW_STEP],
  ArrowDown: [0, ARROW_STEP],
};

interface Picture extends PictureSize {
  readonly url: string;
}

/** Opens a chosen file; its URL is the caller's to revoke. */
async function openPicture(file: File): Promise<Picture | "too-large" | "unreadable"> {
  if (!TYPES.includes(file.type)) return "unreadable";
  if (file.size > FILE_MAX_MB * 1024 * 1024) return "too-large";
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  const opened = await image.decode().then(
    () => image.naturalWidth > 0 && image.naturalHeight > 0,
    () => false,
  );
  if (opened) return { url, width: image.naturalWidth, height: image.naturalHeight };
  URL.revokeObjectURL(url);
  return "unreadable";
}

function Title({ children, hint }: { readonly children: ReactNode; readonly hint: string }) {
  return (
    <>
      <DialogPrimitive.Title className="px-5 pt-5 text-base leading-5 font-semibold text-nd-text">
        {children}
      </DialogPrimitive.Title>
      <DialogPrimitive.Description className="px-5 pt-1 text-nd-body text-nd-text-muted">
        {hint}
      </DialogPrimitive.Description>
    </>
  );
}

function ChooseImage(props: {
  readonly onPick: (picture: Picture) => void;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<"too-large" | "unreadable" | null>(null);
  // Only the last file chosen counts, and none once the window is gone.
  const latest = useRef<File | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a file still being read when the window goes; its URL is then revoked
  useEffect(() => () => void (latest.current = null), []);

  const read = async (file: File | undefined) => {
    if (file === undefined) return;
    latest.current = file;
    setProblem(null);
    const picture = await openPicture(file);
    if (latest.current !== file) {
      if (typeof picture !== "string") URL.revokeObjectURL(picture.url);
    } else if (typeof picture === "string") setProblem(picture);
    else props.onPick(picture);
  };

  return (
    <>
      <Title hint={gt`PNG, JPEG or WebP.`}>{gt`Choose an image`}</Title>
      <input
        ref={input}
        type="file"
        accept={TYPES.join(",")}
        aria-label={gt`Image file`}
        data-testid="space-image-file"
        className="hidden"
        onChange={(event) => {
          void read(event.target.files?.[0]);
          // The same file can be chosen again.
          event.target.value = "";
        }}
      />
      <div className="px-5 pt-4">
        <Button type="button" size="sm" autoFocus onClick={() => input.current?.click()}>
          <FolderOpenIcon />
          {gt`Browse my files`}
        </Button>
      </div>
      {problem === null ? null : (
        <p role="alert" className="px-5 pt-3 text-xs text-destructive-foreground">
          {problem === "too-large"
            ? gt`This image is too large. Choose one under ${{ size: FILE_MAX_MB }} MB.`
            : gt`This image can't be opened. Try a PNG, a JPEG or a WebP.`}
        </p>
      )}
      <div className="flex justify-end px-5 pt-5 pb-5">
        <Button type="button" size="sm" variant="ghost-muted" onClick={props.onBack}>
          {gt({ context: "button, returns to the step before" })`Back`}
        </Button>
      </div>
    </>
  );
}

function PlaceImage(props: {
  readonly picture: Picture;
  readonly onKeep: (dataUrl: string) => void;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const { picture } = props;
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const held = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const helpId = useId();
  const [placing, setPlacing] = useState(CENTERED);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- focuses the stage and holds its wheel listener, which React cannot add as not passive
  useEffect(() => {
    const element = stage.current;
    if (element === null) return;
    element.focus({ preventScroll: true });
    // Not React's own wheel event, which cannot keep the page from zooming with the picture.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const turned =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 33 : event.deltaY;
      // Two fingers spread on a touchpad come as small turns with Ctrl.
      const by = Math.exp(-turned * (event.ctrlKey ? 0.01 : 0.0006));
      setPlacing((current) => zoomed(picture, current, current.zoom * by));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [picture]);

  const drag = (event: PointerEvent) => {
    const from = held.current;
    if (from === null) return;
    held.current = { x: event.clientX, y: event.clientY };
    setPlacing((current) =>
      moved(picture, current, event.clientX - from.x, event.clientY - from.y),
    );
  };
  const release = () => {
    held.current = null;
  };
  const { width, height } = shownSize(picture, placing.zoom);
  const frame = { width: FRAME, height: FRAME, borderRadius: FRAME * SPACE_ICON_RADIUS };

  return (
    <>
      <Title hint={gt`Drag it to center it.`}>{gt`Place the image`}</Title>
      <div
        ref={stage}
        role="group"
        tabIndex={0}
        aria-label={gt`Image to place`}
        aria-describedby={helpId}
        data-testid="space-image-stage"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          held.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerMove={drag}
        onPointerUp={release}
        onPointerCancel={release}
        onKeyDown={(event) => {
          const step = ARROWS[event.key];
          if (step === undefined) return;
          event.preventDefault();
          setPlacing((current) => moved(picture, current, ...step));
        }}
        className="relative mt-4 grid shrink-0 cursor-grab touch-none place-items-center overflow-hidden bg-black outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing"
        style={{ height: FRAME + 48 }}
      >
        <span id={helpId} className="sr-only">
          {gt`The arrow keys move it.`}
        </span>
        {/* Under a see-through picture, what the space's image is drawn on. */}
        <span aria-hidden className="absolute bg-nd-panel" style={frame} />
        <img
          ref={image}
          src={picture.url}
          alt=""
          draggable={false}
          className="pointer-events-none absolute top-1/2 left-1/2 max-w-none"
          style={{
            width,
            height,
            transform: `translate(calc(-50% + ${placing.x}px), calc(-50% + ${placing.y}px))`,
          }}
        />
        <span
          aria-hidden
          className="pointer-events-none absolute outline-2 outline-white"
          style={{ ...frame, boxShadow: "0 0 0 999px rgb(0 0 0 / 0.58)" }}
        />
      </div>
      <div className="flex items-center gap-3 px-5 pt-4 text-nd-text-muted">
        <MinusIcon aria-hidden className="size-4" />
        <input
          type="range"
          aria-label={gt({ context: "how large a picture is shown" })`Size`}
          aria-valuetext={`${Math.round(placing.zoom * 100)} %`}
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={placing.zoom}
          onChange={(event) => setPlacing(zoomed(picture, placing, Number(event.target.value)))}
          className="h-6 min-w-0 flex-1 cursor-pointer accent-nd-text"
        />
        <PlusIcon aria-hidden className="size-4" />
      </div>
      <div className="flex justify-end gap-1.5 px-5 pt-4 pb-5">
        <Button type="button" size="sm" variant="ghost-muted" onClick={props.onBack}>
          {gt({ context: "button, returns to the step before" })`Back`}
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            const kept = image.current === null ? null : keptImage(image.current, placing);
            if (kept !== null) props.onKeep(kept);
          }}
        >
          {gt({ context: "button, keeps the image as it is placed" })`Keep`}
        </Button>
      </div>
    </>
  );
}

/** Chooses a file, then what of it is shown. The form behind changes only once it is kept. */
export function SpaceImageSteps({
  stepBackRef,
  onKeep,
  onCancel,
}: {
  /** What Escape does in the window, wherever its focus is. */
  readonly stepBackRef: RefObject<(() => void) | null>;
  readonly onKeep: (dataUrl: string) => void;
  readonly onCancel: () => void;
}) {
  const [picture, setPicture] = useState<Picture | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- holds the file's object URL, revoked once it is no longer shown
  useEffect(() => {
    if (picture !== null) return () => URL.revokeObjectURL(picture.url);
  }, [picture]);
  const back = picture === null ? onCancel : () => setPicture(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- registers this step for the window's Escape, until the steps are gone
  useEffect(() => {
    stepBackRef.current = back;
    return () => {
      stepBackRef.current = null;
    };
  });
  return (
    <div className="flex min-h-0 flex-col overflow-y-auto [scrollbar-width:none]">
      {picture === null ? (
        <ChooseImage onPick={setPicture} onBack={back} />
      ) : (
        <PlaceImage picture={picture} onKeep={onKeep} onBack={back} />
      )}
    </div>
  );
}
