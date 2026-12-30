import type { DesignElement } from "@yunoo/contracts";

/** The name that was given to a page or a screen, or null. */
export const designName = ({ props }: DesignElement): string | null =>
  typeof props.name === "string" && props.name !== "" ? props.name : null;
