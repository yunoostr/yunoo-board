/** The sheet a PDF is made for, and where a drawing goes on it. */
import type { DesignSize } from "../../designView";

export const EXPORT_PAPERS = [
  { id: "a3", name: "A3", width: 297, height: 420, unit: "mm" },
  { id: "a4", name: "A4", width: 210, height: 297, unit: "mm" },
  { id: "a5", name: "A5", width: 148, height: 210, unit: "mm" },
  { id: "letter", name: "Letter", width: 8.5, height: 11, unit: "in" },
  { id: "legal", name: "Legal", width: 8.5, height: 14, unit: "in" },
  { id: "tabloid", name: "Tabloid", width: 11, height: 17, unit: "in" },
] as const;
/** `own` is a sheet of the drawing's size. */
export type ExportPaper = (typeof EXPORT_PAPERS)[number]["id"] | "own";

/** Units of a drawing in one of each: 96 an inch, as CSS has it and the papers of a new frame do. */
const UNITS = { in: 96, mm: 96 / 25.4 };
/** Points of a PDF in a unit of a drawing. */
const POINTS = 72 / 96;
/** Past it, readers of PDF do not open a page or cut it. In points. */
const LONGEST_SIDE = 14_400;
/** A frame is as large as a sheet in whole units, which no sheet is. */
const SAME = 1;

export interface ExportSheet {
  /** In points. */
  readonly page: DesignSize;
  /** What a person is told. */
  readonly size: DesignSize;
  readonly unit: "mm" | "in";
  /** Points in a unit of the drawing. */
  readonly scale: number;
  /** Where the corner of the drawing goes, in points from the top left one. */
  readonly x: number;
  readonly y: number;
}

/** The paper turned the way the drawing is. */
const turnedLike = (
  { width, height }: DesignSize,
  { width: short, height: long }: DesignSize,
): DesignSize => (width > height ? { width: long, height: short } : { width: short, height: long });

/** The paper a drawing already has the size of, or its own. */
export function paperOf(size: DesignSize): ExportPaper {
  const found = EXPORT_PAPERS.find((paper) => {
    const { width, height } = turnedLike(size, paper);
    const units = UNITS[paper.unit];
    return (
      Math.abs(width * units - size.width) <= SAME && Math.abs(height * units - size.height) <= SAME
    );
  });
  return found?.id ?? "own";
}

/** The whole drawing in the middle of the sheet, as large as fits. */
export function sheetOf(size: DesignSize, wanted: ExportPaper): ExportSheet {
  const paper = EXPORT_PAPERS.find(({ id }) => id === wanted);
  if (paper === undefined) {
    const page = { width: size.width * POINTS, height: size.height * POINTS };
    const inMm = (length: number) => Math.round((length / UNITS.mm) * 10) / 10;
    return {
      page,
      size: { width: inMm(size.width), height: inMm(size.height) },
      unit: "mm",
      scale: POINTS,
      x: 0,
      y: 0,
    };
  }
  const { unit } = paper;
  const said = turnedLike(size, paper);
  const page = {
    width: said.width * UNITS[unit] * POINTS,
    height: said.height * UNITS[unit] * POINTS,
  };
  const [across, down] = [page.width / size.width, page.height / size.height];
  // A frame made for this paper covers it to the edge, without a white line where it was rounded.
  const scale = paperOf(size) === wanted ? Math.max(across, down) : Math.min(across, down);
  return {
    page,
    size: said,
    unit,
    scale,
    x: (page.width - size.width * scale) / 2,
    y: (page.height - size.height * scale) / 2,
  };
}
export const fitsPdf = ({ page }: ExportSheet) => Math.max(page.width, page.height) <= LONGEST_SIDE;
