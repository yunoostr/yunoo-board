import { WITHHELD } from "@yunoo/contracts";
import { useGT } from "gt-react";

/** A text the server took a secret out of, with the mark it left said in the app's language. */
export function useWithheldText() {
  const gt = useGT();
  return (text: string) => text.replaceAll(WITHHELD, () => gt`[hidden]`);
}

/**
 * The same for a text a person edits. `typed` puts the server's own mark back, which it knows from
 * a word of the text, where `known`, the text it gave, has one.
 */
export function useWithheldField() {
  const gt = useGT();
  const shown = useWithheldText();
  return {
    shown,
    typed: (text: string, known: string | undefined) =>
      known?.includes(WITHHELD) === true ? text.replaceAll(gt`[hidden]`, () => WITHHELD) : text,
  };
}
