import type { AppAccountName } from "@yunoo/shared/appAccountName";
import { useGT } from "gt-react";

/** An account's name as every page writes it; null for the only account of its app, unnamed. */
export function useAppAccountText() {
  const gt = useGT();
  return ({ label, number }: AppAccountName): string | null =>
    label === null
      ? number === undefined
        ? null
        : gt`Account ${{ number }}`
      : number === undefined
        ? label
        : `${label} (${number})`;
}
