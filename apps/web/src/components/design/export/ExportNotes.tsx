import { part, plural, useGT } from "gt-react";

import type { PreparedDrawing } from "./exportDrawing";
import type { ExportFormat, ExportScale } from "./exportFile";

/** Why no file can be made of what is chosen, as it is chosen. */
export function TooLarge({
  format,
  scale,
  largest,
}: {
  readonly format: ExportFormat;
  readonly scale: ExportScale;
  readonly largest: ExportScale | null;
}) {
  const gt = useGT();
  return (
    <p role="alert" className="text-xs">
      {format === "pdf"
        ? gt`This is too large for a PDF of its own size. Choose a paper.`
        : largest === null
          ? gt`This is too large for an image, even at 1×. Export it as SVG, or select a smaller part.`
          : gt`This is too large for an image at ${{ scale }}×. It fits up to ${{ largest }}×.`}
    </p>
  );
}

const joined = (lists: ReadonlyArray<ReadonlyArray<string>>) =>
  [...new Set(lists.flat())].filter((each) => each !== "").join(", ");

/** What the files will not show as this screen does, and what they hold that it does not show. */
export function FileNotes({
  format,
  drawings,
  hiddenCount,
}: {
  readonly format: ExportFormat;
  readonly drawings: ReadonlyArray<PreparedDrawing>;
  /** Of the selected elements, those that give no file. */
  readonly hiddenCount: number;
}) {
  const gt = useGT();
  const isTextCut = drawings.some(({ shown }) => shown.isTextCut);
  const hasBlurBehind = drawings.some(({ shown }) => shown.hasBlurBehind);
  const missing = joined(drawings.map(({ fonts }) => fonts.missing));
  const strays = joined(drawings.map(({ fonts }) => fonts.strays.split(" ")));
  const notes = [
    hiddenCount === 0
      ? null
      : gt`${plural({ count: hiddenCount }, { one: part`${{ count: hiddenCount }} selected element is hidden, and gives no file.`, other: part`${{ count: hiddenCount }} selected elements are hidden, and give no file.` })}`,
    format !== "png" && isTextCut
      ? gt`A frame cuts some of the text. The file holds that text in full, even the part you do not see.`
      : null,
    format === "svg" && hasBlurBehind
      ? gt`An SVG cannot blur what is behind an element. Export a PNG to keep that blur.`
      : format === "pdf" && hasBlurBehind
        ? gt`A PDF cannot blur what is behind an element. Export a PNG to keep that blur.`
        : null,
    missing === ""
      ? null
      : gt`Missing fonts: ${{ names: missing }}. Their text is in Inter in the file, as on the drawing.`,
    format !== "png" && format !== "pdf" && strays !== ""
      ? gt`Some characters use this device's own fonts, which are not in the file: ${{ characters: strays }}. They may look different elsewhere.`
      : format === "pdf" && strays !== ""
        ? gt`Some characters use this device's own fonts: ${{ characters: strays }}. Their lines go into the file as pictures, which cannot be selected.`
        : null,
  ].filter((note) => note !== null);
  return notes.map((note) => (
    <p key={note} className="wrap-anywhere text-muted-foreground text-xs">
      {note}
    </p>
  ));
}
