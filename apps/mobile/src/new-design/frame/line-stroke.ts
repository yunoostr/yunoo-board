import { ND } from "../metrics";

/** Tabler scales its stroke with the icon; this keeps one thickness at every size. */
export function lineStroke(size: number): number {
  return (ND.iconStroke * 24) / size;
}
