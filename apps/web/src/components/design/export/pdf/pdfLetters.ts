/**
 * Letters in a PDF: each one an outline that the file draws by name (a font of type 3), with what it
 * writes beside it. They are sharp at every size, and can be selected, searched and copied.
 */
import type { DesignPoint } from "../../designView";
import type { Letter, LetterFace } from "./letters";
import { num, nums, type PdfFile, type PdfRef, pdfText } from "./pdfFile";
import { letterOperators } from "./pdfPath";

/** A code is one byte. */
const MOST_CODES = 256;

interface Drawn {
  readonly outline: string;
  readonly advance: number;
  readonly text: string;
}
interface LetterFont {
  readonly name: string;
  readonly ref: PdfRef;
  readonly face: LetterFace;
  readonly letters: Array<Drawn>;
}

export function pdfLetters(file: PdfFile) {
  const fonts: Array<LetterFont> = [];
  /** The font a face goes on in, by the key of the face. */
  const open = new Map<string, LetterFont>();
  const codes = new Map<string, { readonly font: LetterFont; readonly code: number }>();

  const codeOf = ({ face, glyph, text }: Letter) => {
    const key = `${face.key} ${glyph.id} ${text}`;
    const known = codes.get(key);
    if (known !== undefined) return known;
    let font = open.get(face.key);
    if (font === undefined || font.letters.length === MOST_CODES) {
      font = { name: `F${fonts.length + 1}`, ref: file.reserve(), face, letters: [] };
      fonts.push(font);
      open.set(face.key, font);
    }
    const outline = letterOperators(glyph.path.commands, (point) => point);
    const code = font.letters.push({ outline, advance: glyph.advanceWidth, text }) - 1;
    const made = { font, code };
    codes.set(key, made);
    return made;
  };

  return {
    /** What writes the letters from `start`, y down, in the color there is. */
    show: (letters: ReadonlyArray<Letter>, size: number, start: DesignPoint): string => {
      const steps: Array<string> = ["BT"];
      let current: LetterFont | null = null;
      /** Where the next letter goes by itself. */
      let pen: DesignPoint | null = null;
      let line: Array<string> = [];
      const flush = () => {
        if (line.length > 0) steps.push(`[${line.join("")}]TJ`);
        line = [];
      };
      for (const letter of letters) {
        const { font, code } = codeOf(letter);
        const at = { x: start.x + letter.x, y: start.y + letter.y };
        if (font !== current) {
          flush();
          steps.push(`/${font.name} ${num(size)} Tf`);
          current = font;
          pen = null;
        }
        if (pen === null || Math.abs(pen.y - at.y) > 1e-6) {
          flush();
          steps.push(`1 0 0 -1 ${nums(at.x, at.y)} Tm`);
        } else if (Math.abs(at.x - pen.x) > 1e-4) {
          line.push(num(((pen.x - at.x) / size) * 1000));
        }
        line.push(`<${code.toString(16).padStart(2, "0")}>`);
        const { advanceWidth } = letter.glyph;
        pen = { x: at.x + (advanceWidth * size) / letter.face.font.unitsPerEm, y: at.y };
      }
      flush();
      steps.push("ET");
      return steps.join("\n");
    },
    /** Writes the fonts themselves, each with its name: once every text has been shown. */
    finish: async (): Promise<ReadonlyArray<readonly [name: string, ref: PdfRef]>> => {
      for (const { ref, face, letters } of fonts) {
        const { unitsPerEm, bbox } = face.font;
        const room = face.thicker + Math.max(0, face.lean) * unitsPerEm;
        const box = nums(bbox.minX - room, bbox.minY - room, bbox.maxX + room, bbox.maxY + room);
        const outlines: Array<PdfRef> = [];
        for (const { outline, advance } of letters) {
          const thicker = face.thicker > 0 ? `${num(face.thicker)} w 1 j\n` : "";
          const paint = outline === "" ? "" : `${outline}\n${face.thicker > 0 ? "B" : "f"}`;
          outlines.push(await file.stream("", `${num(advance)} 0 ${box} d1\n${thicker}${paint}`));
        }
        const said = letters.flatMap(({ text }, code) =>
          text === "" ? [] : [`<${code.toString(16).padStart(2, "0")}>${utf16(text)}`],
        );
        const map = await file.stream("", unicodeMap(said));
        const unit = 1 / unitsPerEm;
        const names = letters.map((_, code) => `/l${code}`);
        file.fill(
          ref,
          "<</Type/Font/Subtype/Type3",
          `/FontBBox[${box}]/FontMatrix[${[unit, 0, face.lean * unit, unit, 0, 0].map(exact).join(" ")}]`,
          `/FirstChar 0/LastChar ${letters.length - 1}`,
          `/Widths[${letters.map(({ advance }) => num(advance)).join(" ")}]`,
          `/Encoding<</Type/Encoding/Differences[0${names.join("")}]>>`,
          `/CharProcs<<${names.map((name, code) => `${name} ${outlines[code]}`).join("")}>>`,
          `/Resources<<>>/ToUnicode ${map}>>`,
        );
      }
      return fonts.map(({ name, ref }) => [name, ref] as const);
    },
  };
}

/** More digits than a place needs: a letter is a thousand times larger than its unit. */
const exact = (value: number) => (value === 0 ? "0" : value.toFixed(10).replace(/\.?0+$/, ""));

const utf16 = (text: string) => pdfText(text).replace("<FEFF", "<");
/** Which text each code stands for, at most a hundred in one list. */
function unicodeMap(said: ReadonlyArray<string>): string {
  const lists: Array<string> = [];
  for (let at = 0; at < said.length; at += 100) {
    const some = said.slice(at, at + 100);
    lists.push(`${some.length} beginbfchar\n${some.join("\n")}\nendbfchar`);
  }
  return [
    "/CIDInit/ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo<</Registry(Adobe)/Ordering(UCS)/Supplement 0>>def",
    "/CMapName/Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<00><FF>",
    "endcodespacerange",
    ...lists,
    "endcmap",
    "CMapName currentdict/CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
}
