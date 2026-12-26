import { WITHHELD } from "@yunoo/contracts";
import { useGT } from "gt-react";

/** A text the server took a secret out of, with the mark it left said in the app's language. */
export function useWithheldText() {
  const gt = useGT();
  return (text: string) => text.replaceAll(WITHHELD, () => gt`[hidden]`);
}
