import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, DownloadIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { downloadBlob } from "~/components/media/mediaContent";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Switch } from "~/components/ui/switch";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import { elementKind } from "../DesignShapeTools";
import type { DesignBox } from "../designGeometry";
import type { DesignNode, DesignTree } from "../designTree";
import { useDesignSize } from "../useDesignSize";
import { drawingSvg } from "./drawingSvg";
import { aloneBox, drawingPage, exportDrawing, isHidden } from "./exportDrawing";
import type { ShownParts } from "./drawingInk";
import type { ExportFonts } from "./exportFonts";
import {
  EXPORT_SCALES,
  type ExportScale,
  exportFileName,
  fitsImage,
  largestScale,
  paintPng,
  pixelsOf,
  svgAddress,
} from "./exportFile";
import { useExportDrawing } from "./useExportDrawing";

const WHITE = "#ffffff";
/** Shows through what is transparent. The theme's own colors would pass for the drawing's. */
const SQUARES =
  "conic-gradient(#e4e4e7 25%, #ffffff 0 50%, #e4e4e7 0 75%, #ffffff 0) 0 0 / 16px 16px";

type ExportFormat = "png" | "svg";
/** How an export ended, for one choice of element, format and scale. */
interface Outcome {
  readonly wanted: string;
  /** Null when no file could be made. */
  readonly file: string | null;
}

export interface DesignExportProps {
  readonly tree: DesignTree | null;
  /** What is selected, when it is only one. */
  readonly node: DesignNode | null;
  readonly isSeveral: boolean;
}

/** The export in the side panel. Closed, it prepares nothing. */
export function DesignExport(props: DesignExportProps) {
  return (
    <div className="border-border border-t">
      <Collapsible>
        <CollapsibleTrigger className="group flex h-11 w-full items-center justify-between px-4 font-medium text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <T context="make a file of a drawing">Export</T>
          <ChevronDownIcon
            aria-hidden
            className="-rotate-90 size-4 text-muted-foreground transition-transform group-data-panel-open:rotate-0 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="px-4 pb-4">
            <ExportSettings {...props} />
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

/** The same, from a button, where the side panel is not there. */
export function DesignExportButton({
  className,
  ...props
}: DesignExportProps & { readonly className?: string | undefined }) {
  const gt = useGT();
  return (
    <Popover>
      <PopoverTrigger
        disabled={props.tree === null}
        render={
          <Button
            size="icon-sm"
            variant="ghost-muted"
            className={className}
            aria-label={gt({ context: "make a file of a drawing" })`Export`}
          />
        }
      >
        <DownloadIcon />
      </PopoverTrigger>
      <PopoverPopup align="end" width="sm">
        <ExportSettings {...props} />
      </PopoverPopup>
    </Popover>
  );
}

function ExportSettings({ tree, node, isSeveral }: DesignExportProps) {
  if (isSeveral) {
    return (
      <p className="text-muted-foreground text-sm">
        <T>One element, group or frame is exported at a time. Select only one.</T>
      </p>
    );
  }
  if (tree === null || node === null) {
    return (
      <p className="text-muted-foreground text-sm">
        <T>Select something in the drawing to export it.</T>
      </p>
    );
  }
  if (isHidden(tree, node)) {
    return (
      <p className="text-muted-foreground text-sm">
        <T>This is hidden, so there is nothing to export.</T>
      </p>
    );
  }
  return <ElementExport node={node} box={aloneBox(tree, node)} />;
}

function ElementExport({ node, box }: { readonly node: DesignNode; readonly box: DesignBox }) {
  const gt = useGT();
  const messages = useMessages();
  const sizeText = useDesignSize();
  const switchId = useId();
  const [format, setFormat] = useState<ExportFormat>("png");
  const [scale, setScale] = useState<ExportScale>(2);
  const [isTransparent, setIsTransparent] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [isBusy, setIsBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const wanted = `${format} ${scale} ${node.element.id}`;
  // What came of another choice says nothing of this one.
  const shown = outcome?.wanted === wanted ? outcome : null;
  // A panel closed meanwhile wants no file any more.
  const isOpen = useRef(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a download, which is outside React, must not outlive the panel that asked for it
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);
  const prepared = useExportDrawing(node, box, attempt);
  const drawing = prepared?.drawing ?? null;
  const isUnread = prepared !== null && drawing === null;
  const fits = drawing === null || format === "svg" || fitsImage(drawing.size, scale);
  const address =
    drawing === null
      ? null
      : svgAddress(format === "png" ? drawingPage(drawing) : drawingSvg(drawing));

  const make = async (): Promise<Outcome | null> => {
    // The element as it is now: the preview may be a moment behind.
    const latest = await exportDrawing(node, box);
    // The preview says so once it has caught up.
    if (format === "png" && !fitsImage(latest.size, scale)) return null;
    const { name } = node.element.props;
    const kind = messages(elementKind(node.element).label);
    const file = exportFileName(typeof name === "string" ? name : null, kind, format, scale);
    const blob =
      format === "png"
        ? await paintPng(drawingPage(latest), latest.size, scale, isTransparent ? null : WHITE)
        : new Blob([drawingSvg(latest)], { type: "image/svg+xml" });
    if (!isOpen.current) return null;
    downloadBlob(blob, file);
    return { wanted, file };
  };
  const run = async () => {
    setIsBusy(true);
    setOutcome(null);
    setOutcome(await make().catch(() => ({ wanted, file: null })));
    setIsBusy(false);
  };

  const pixels = drawing === null ? null : pixelsOf(drawing.size, format === "png" ? scale : 1);
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div
        className="flex h-40 items-center justify-center overflow-hidden rounded-lg border border-border p-3"
        style={{ background: format === "svg" || isTransparent ? SQUARES : WHITE }}
      >
        {address === null ? null : (
          <img src={address} alt={gt`Preview of the export`} className="max-h-full max-w-full" />
        )}
      </div>
      <ToggleGroup
        aria-label={gt`Format`}
        className="w-full *:flex-1"
        value={[format]}
        onValueChange={([next]) => {
          if (next === "png" || next === "svg") setFormat(next);
        }}
      >
        <Toggle value="png">PNG</Toggle>
        <Toggle value="svg">SVG</Toggle>
      </ToggleGroup>
      {format === "svg" ? null : (
        <>
          <ToggleGroup
            aria-label={gt`Scale`}
            className="w-full *:flex-1"
            value={[String(scale)]}
            onValueChange={([next]) => {
              const chosen = EXPORT_SCALES.find((each) => String(each) === next);
              if (chosen !== undefined) setScale(chosen);
            }}
          >
            {EXPORT_SCALES.map((each) => (
              <Toggle key={each} value={String(each)}>
                {each}×
              </Toggle>
            ))}
          </ToggleGroup>
          <div className="flex min-h-6 items-center justify-between gap-2">
            <label htmlFor={switchId}>
              <T>Transparent background</T>
            </label>
            <Switch
              id={switchId}
              size="sm"
              checked={isTransparent}
              onCheckedChange={setIsTransparent}
            />
          </div>
        </>
      )}
      {/* Keeps its line while the drawing is measured. */}
      <p className="min-h-5 text-muted-foreground tabular-nums">
        {pixels === null ? null : gt`${{ size: sizeText.size(pixels) }} px`}
      </p>
      {drawing === null ? null : fits ? (
        <FileNotes format={format} fonts={drawing.fonts} shown={drawing.shown} />
      ) : (
        <TooLarge scale={scale} largest={largestScale(drawing.size)} />
      )}
      {isUnread ? (
        <p role="alert" className="text-destructive-foreground text-xs">
          <T>The preview could not be made. Check your connection, then try again.</T>
        </p>
      ) : shown?.file === null ? (
        <p role="alert" className="text-destructive-foreground text-xs">
          {format === "png"
            ? gt`The image could not be made. Try a smaller scale.`
            : gt`The file could not be made. Try again.`}
        </p>
      ) : null}
      {isUnread ? (
        <Button variant="outline" onClick={() => setAttempt(attempt + 1)}>
          <T>Try again</T>
        </Button>
      ) : (
        <Button variant="outline" disabled={drawing === null || !fits || isBusy} onClick={run}>
          <DownloadIcon />
          {isBusy ? (
            <T context="a file of a drawing is being made">Exporting…</T>
          ) : (
            <T context="make a file of a drawing">Export</T>
          )}
        </Button>
      )}
      <p role="status" className="sr-only">
        {shown?.file == null ? null : gt`Exported as ${{ name: shown.file }}`}
      </p>
    </div>
  );
}

function TooLarge({
  scale,
  largest,
}: {
  readonly scale: ExportScale;
  readonly largest: ExportScale | null;
}) {
  const gt = useGT();
  return (
    <p role="alert" className="text-xs">
      {largest === null
        ? gt`This is too large for an image, even at 1×. Export it as SVG, or select a smaller part.`
        : gt`This is too large for an image at ${{ scale }}×. It fits up to ${{ largest }}×.`}
    </p>
  );
}

/** What the file will not show as this screen does, and what it holds that the screen does not show. */
function FileNotes({
  format,
  fonts: { named, missing, strays },
  shown: { isTextCut, hasBlurBehind },
}: {
  readonly format: ExportFormat;
  readonly fonts: ExportFonts;
  readonly shown: ShownParts;
}) {
  const gt = useGT();
  const absent = (format === "svg" ? named : missing).join(", ");
  const notes = [
    format === "svg" && isTextCut
      ? gt`A frame cuts some of the text. The file holds that text in full, even the part you do not see.`
      : null,
    format === "svg" && hasBlurBehind
      ? gt`An SVG cannot blur what is behind an element. Export a PNG to keep that blur.`
      : null,
    absent === ""
      ? null
      : format === "svg"
        ? gt`Fonts that are not in the file: ${{ names: absent }}. Where they are not installed, the text will look different.`
        : gt`Fonts this device does not have: ${{ names: absent }}. The image shows the text in another font, as the drawing does here.`,
    format === "svg" && strays !== ""
      ? gt`Some characters use this device's own fonts, which are not in the file: ${{ characters: strays }}. They may look different elsewhere.`
      : null,
  ].filter((note) => note !== null);
  return notes.map((note) => (
    <p key={note} className="wrap-anywhere text-muted-foreground text-xs">
      {note}
    </p>
  ));
}
