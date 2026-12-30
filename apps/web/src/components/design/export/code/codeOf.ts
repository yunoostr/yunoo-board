import type { PreparedDrawing } from "../exportDrawing";
import { type CodeLanguage, htmlCode, reactCode } from "./codeText";
import { codeTree, type DesignCode } from "./codeTree";

/** Past this many characters, what is copied would hang the editor it is pasted in. */
export const LONGEST_COPY = 1_000_000;

/** Null for a drawing that holds something no code is written for yet. */
export function codeOf(drawing: PreparedDrawing): DesignCode | null {
  try {
    return codeTree(drawing);
  } catch {
    return null;
  }
}

/** `name` is that of the page, or of the component. */
export const codeText = (code: DesignCode, language: CodeLanguage, name: string) =>
  language === "html" ? htmlCode(code, name) : reactCode(code, name);
