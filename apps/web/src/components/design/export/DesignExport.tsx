import { part, plural, T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, DownloadIcon } from "~/icons";
import { useEffect, useId, useRef, useState } from "react";

import { downloadBlob } from "~/components/media/mediaContent";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import { elementKind } from "../DesignShapeTools";
import { layerName } from "../designText";
import type { DesignNode, DesignTree } from "../designTree";
import type { DesignSize } from "../designView";
import { useDesignSize } from "../useDesignSize";
import { CodeLanguageField, CodeNotes, CopyCode } from "./code/CodeFields";
import { codeOf, codeText } from "./code/codeOf";
import { isCode } from "./code/codeText";
import { drawingSvg } from "./drawingSvg";
import { drawingPage, exportDrawing, oncePerDrawing, type PreparedDrawing } from "./exportDrawing";
import {
  EXPORT_SCALES,
  type ExportFormat,
  exportFileNames,
  type ExportScale,
  fitsImage,
  largestScale,
  paintPng,
  pixelsOf,
  svgAddress,
  WHITE,
} from "./exportFile";
import { FileNotes, TooLarge } from "./ExportNotes";
import { ExportPreview } from "./ExportPreview";
import { aloneBox, isHidden } from "./measureDrawing";
import { EXPORT_PAPERS, type ExportPaper, fitsPdf, paperOf, sheetOf } from "./pdf/paper";
import { type ExportItem, useExportDrawings } from "./useExportDrawings";

const FORMATS: ReadonlyArray<ExportFormat> = ["png", "svg", "pdf", "html"];
/** They are all made before any is saved. */
const MOST_FILES = 50;

/** How an export ended, for one choice of elements and settings. */
interface Outcome {
  readonly wanted: string;
  /** Null when the files could not be made: then none is saved. */
  readonly files: ReadonlyArray<string> | null;
  /** Whether a PDF holds a text as a picture, for another reason than the panel gives before. */
  readonly hasTextPictures: boolean;
}
interface ExportChoice {
  readonly format: ExportFormat;
  readonly scale: ExportScale;
  readonly isTransparent: boolean;
  /** Null for the one each drawing has the size of. */
  readonly paper: ExportPaper | null;
}

export interface DesignExportProps {
  readonly tree: DesignTree | null;
  /** What is selected: one file for each. */
  readonly nodes: ReadonlyArray<DesignNode>;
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

function ExportSettings({ tree, nodes }: DesignExportProps) {
  const gt = useGT();
  const seen = tree === null ? [] : nodes.filter((node) => !isHidden(tree, node));
  if (tree === null || nodes.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        <T>Select something in the drawing to export it.</T>
      </p>
    );
  }
  if (tree.isPending) {
    return (
      <p className="text-muted-foreground text-sm">
        <T>Some shapes of this page are not combined yet.</T>
      </p>
    );
  }
  if (seen.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        <T>This is hidden, so there is nothing to export.</T>
      </p>
    );
  }
  if (seen.length > MOST_FILES) {
    return (
      <p className="text-muted-foreground text-sm">
        {gt`Up to ${{ count: MOST_FILES }} files are made at a time. Select fewer elements, or a frame or group that holds them.`}
      </p>
    );
  }
  const items = seen.map((node) => ({ node, box: aloneBox(tree, node) }));
  return <FilesExport items={items} hiddenCount={nodes.length - seen.length} />;
}

const svgPreview = oncePerDrawing((drawing) => svgAddress(drawingSvg(drawing)));
const pagePreview = oncePerDrawing((drawing) => svgAddress(drawingPage(drawing)));

const sheetFor = (size: DesignSize, { paper }: ExportChoice) =>
  sheetOf(size, paper ?? paperOf(size));

async function fileOf(
  drawing: PreparedDrawing,
  choice: ExportChoice,
  title: string,
): Promise<{ readonly blob: Blob; readonly hasTextPictures: boolean }> {
  const { format, scale, isTransparent } = choice;
  if (isCode(format)) {
    const code = codeOf(drawing);
    if (code === null) throw new Error("No code for this drawing");
    const type = format === "html" ? "text/html" : "text/javascript";
    const blob = new Blob([codeText(code, format, title)], { type });
    return { blob, hasTextPictures: false };
  }
  if (format === "png") {
    const background = isTransparent ? null : WHITE;
    const blob = await paintPng(drawingPage(drawing), drawing.size, scale, background);
    return { blob, hasTextPictures: false };
  }
  if (format === "svg") {
    const blob = new Blob([drawingSvg(drawing)], { type: "image/svg+xml" });
    return { blob, hasTextPictures: false };
  }
  // Read only now: it brings what reads font files with it.
  const { drawingPdf } = await import("./pdf/drawingPdf");
  const { file, hasTextPictures } = await drawingPdf(drawing, sheetFor(drawing.size, choice));
  return { blob: file, hasTextPictures: hasTextPictures && drawing.fonts.strays === "" };
}
/** One file for them all: past ten downloads at once, a browser drops the others and says nothing. */
async function zipOf(files: ReadonlyArray<{ readonly name: string; readonly blob: Blob }>) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const { name, blob } of files) {
    const isPacked = /\.(png|pdf)$/.test(name);
    zip.file(name, blob, { compression: isPacked ? "STORE" : "DEFLATE" });
  }
  return zip.generateAsync({ type: "blob" });
}
const fits = (size: DesignSize, choice: ExportChoice) =>
  choice.format === "png"
    ? fitsImage(size, choice.scale)
    : choice.format !== "pdf" || fitsPdf(sheetFor(size, choice));

function FilesExport({
  items,
  hiddenCount,
}: {
  readonly items: ReadonlyArray<ExportItem>;
  readonly hiddenCount: number;
}) {
  const gt = useGT();
  const messages = useMessages();
  const sizeText = useDesignSize();
  const [choice, setChoice] = useState<ExportChoice>({
    format: "png",
    scale: 2,
    isTransparent: true,
    paper: null,
  });
  const [attempt, setAttempt] = useState(0);
  const [isBusy, setIsBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const { format, scale } = choice;
  const wanted = [
    ...Object.values(choice).map(String),
    ...items.map(({ node }) => node.element.id),
  ].join(" ");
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
  const { drawings: prepared, isCurrent } = useExportDrawings(items, attempt);
  const called = items.map(({ node: { element } }) => ({
    name: layerName(element),
    kind: messages(elementKind(element).label),
  }));
  const titles = called.map(({ name, kind }) => name ?? kind);
  const names = exportFileNames(called, format, scale);
  const zipName = `${gt({ context: "the name of a file that holds several drawings" })`Drawings`}.zip`;
  const files = items.map(({ node }, index) => ({
    id: node.element.id,
    name: names[index]!,
    drawing: prepared.get(node.element.id),
  }));
  const drawings = files.flatMap(({ drawing }) => drawing ?? []);
  const isReady = drawings.length === files.length;
  const isUnread = files.some(({ drawing }) => drawing === null);
  const tooLarge = drawings.filter(({ size }) => !fits(size, choice));
  const codes = isCode(format) ? drawings.map(codeOf) : [];

  const make = async (): Promise<Outcome | null> => {
    const made: Array<{ readonly name: string } & Awaited<ReturnType<typeof fileOf>>> = [];
    for (const { node, box } of items) {
      // The element as it is now: the preview may be a moment behind.
      const drawing = await exportDrawing(node, box);
      // The preview says so once it has caught up.
      if (!fits(drawing.size, choice)) return null;
      const index = made.length;
      made.push({ name: names[index]!, ...(await fileOf(drawing, choice, titles[index]!)) });
      if (!isOpen.current) return null;
    }
    const [first] = made;
    const saved = made.length === 1 ? first! : { name: zipName, blob: await zipOf(made) };
    if (!isOpen.current) return null;
    downloadBlob(saved.blob, saved.name);
    const hasTextPictures = made.some((each) => each.hasTextPictures);
    return { wanted, files: names, hasTextPictures };
  };
  const run = async () => {
    setIsBusy(true);
    setOutcome(null);
    setOutcome(await make().catch(() => ({ wanted, files: null, hasTextPictures: false })));
    setIsBusy(false);
  };

  const sizeOf = ({ size }: PreparedDrawing) => {
    if (format !== "pdf")
      return gt`${{ size: sizeText.size(pixelsOf(size, format === "png" ? scale : 1)) }} px`;
    const sheet = sheetFor(size, choice);
    const said = sizeText.size(sheet.size);
    return sheet.unit === "mm"
      ? gt({ context: "a size in millimeters" })`${{ size: said }} mm`
      : gt({ context: "a size in inches" })`${{ size: said }} in`;
  };
  const previewOf = (
    drawing: PreparedDrawing | null | undefined,
    label: string,
    isSmall: boolean,
  ) => (
    <ExportPreview
      address={
        drawing == null
          ? null
          : format === "svg" || format === "pdf"
            ? svgPreview(drawing)
            : pagePreview(drawing)
      }
      size={drawing?.size ?? null}
      sheet={drawing != null && format === "pdf" ? sheetFor(drawing.size, choice) : null}
      isTransparent={format === "svg" || isCode(format) || choice.isTransparent}
      label={label}
      className={isSmall ? "h-10 w-13 p-1" : "h-40 p-3"}
    />
  );
  const [only] = files;
  return (
    <div className="flex flex-col gap-3 text-sm">
      {files.length === 1 ? (
        previewOf(only!.drawing, gt`Preview of the export`, false)
      ) : (
        <ul
          aria-label={gt`Files to export`}
          className="flex max-h-60 flex-col gap-2 overflow-y-auto"
        >
          {files.map(({ id, name, drawing }) => (
            <li key={id} className="flex items-center gap-2">
              {previewOf(drawing, gt`Preview of ${{ name }}`, true)}
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 wrap-anywhere">{name}</p>
                <p className="min-h-4 text-muted-foreground text-xs tabular-nums">
                  {drawing == null ? null : sizeOf(drawing)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      <FormatFields
        choice={choice}
        paper={
          choice.paper ??
          (files.length === 1 && only!.drawing ? paperOf(only!.drawing.size) : "own")
        }
        onChange={(next) => setChoice({ ...choice, ...next })}
      />
      <p className="min-h-5 text-muted-foreground tabular-nums">
        {files.length > 1
          ? gt`Saved together in ${{ name: zipName }}.`
          : // Keeps its line while the drawing is measured.
            only!.drawing == null
            ? null
            : sizeOf(only!.drawing)}
      </p>
      {tooLarge.length === 0 ? (
        <>
          <CodeNotes codes={codes} drawings={isCode(format) ? drawings : []} />
          <FileNotes format={format} drawings={drawings} hiddenCount={hiddenCount} />
        </>
      ) : (
        <TooLarge
          format={format}
          scale={scale}
          largest={
            EXPORT_SCALES.findLast((each) =>
              tooLarge.every(({ size }) => (largestScale(size) ?? 0) >= each),
            ) ?? null
          }
        />
      )}
      {isUnread ? (
        <p role="alert" className="text-destructive-foreground text-xs">
          <T>The preview could not be made. Check your connection, then try again.</T>
        </p>
      ) : shown?.files === null ? (
        <p role="alert" className="text-destructive-foreground text-xs">
          {format === "png"
            ? gt`The image could not be made. Try a smaller scale.`
            : gt`The file could not be made. Try again.`}
        </p>
      ) : shown?.hasTextPictures ? (
        <p role="status" className="text-muted-foreground text-xs">
          <T>Some of the text is a picture in the PDF, and cannot be selected there.</T>
        </p>
      ) : null}
      {isCode(format) && files.length === 1 ? (
        <CopyCode
          code={codes[0] ?? null}
          isCurrent={isCurrent}
          language={format}
          name={titles[0]!}
        />
      ) : null}
      {isUnread ? (
        <Button variant="outline" onClick={() => setAttempt(attempt + 1)}>
          <T>Try again</T>
        </Button>
      ) : (
        <Button
          variant="outline"
          disabled={!isReady || tooLarge.length > 0 || codes.includes(null) || isBusy}
          onClick={run}
        >
          <DownloadIcon />
          {isBusy ? (
            <T context="a file of a drawing is being made">Exporting…</T>
          ) : files.length > 1 ? (
            gt`${plural({ count: files.length }, { one: part`Export ${{ count: files.length }} file`, other: part`Export ${{ count: files.length }} files` })}`
          ) : (
            <T context="make a file of a drawing">Export</T>
          )}
        </Button>
      )}
      <p role="status" className="sr-only">
        {shown?.files == null
          ? null
          : shown.files.length === 1
            ? gt`Exported as ${{ name: shown.files[0]! }}`
            : gt`${plural({ count: shown.files.length }, { one: part`${{ count: shown.files.length }} file exported`, other: part`${{ count: shown.files.length }} files exported` })}`}
      </p>
    </div>
  );
}

function FormatFields({
  choice: { format, scale, isTransparent },
  paper,
  onChange,
}: {
  readonly choice: ExportChoice;
  /** The one that is used now, chosen or not. */
  readonly paper: ExportPaper;
  readonly onChange: (next: Partial<ExportChoice>) => void;
}) {
  const gt = useGT();
  const switchId = useId();
  const ownSize = gt`Size of the drawing`;
  return (
    <>
      <ToggleGroup
        aria-label={gt`Format`}
        className="w-full *:flex-1"
        value={[isCode(format) ? "html" : format]}
        onValueChange={([next]) => {
          const chosen = FORMATS.find((each) => each === next);
          if (chosen !== undefined) onChange({ format: chosen });
        }}
      >
        {FORMATS.map((each) => (
          <Toggle key={each} value={each}>
            {each === "html" ? (
              <T context="HTML or React code of a drawing">Code</T>
            ) : (
              each.toUpperCase()
            )}
          </Toggle>
        ))}
      </ToggleGroup>
      {isCode(format) ? (
        <CodeLanguageField language={format} onChange={(next) => onChange({ format: next })} />
      ) : null}
      {format === "pdf" ? (
        <Select
          value={paper}
          onValueChange={(next) => {
            if (next !== null) onChange({ paper: next });
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Paper`} className="min-w-0">
            <span className="min-w-0 truncate">
              {EXPORT_PAPERS.find(({ id }) => id === paper)?.name ?? ownSize}
            </span>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            <SelectItem value="own">{ownSize}</SelectItem>
            {EXPORT_PAPERS.map(({ id, name }) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
      {format === "png" ? (
        <>
          <ToggleGroup
            aria-label={gt`Scale`}
            className="w-full *:flex-1"
            value={[String(scale)]}
            onValueChange={([next]) => {
              const chosen = EXPORT_SCALES.find((each) => String(each) === next);
              if (chosen !== undefined) onChange({ scale: chosen });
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
              onCheckedChange={(next) => onChange({ isTransparent: next })}
            />
          </div>
        </>
      ) : null}
    </>
  );
}
