/** An element that a message points at, as it is shown. */
import type { DesignElementContextRecord, DesignTarget } from "@yunoo/contracts";
import type { IconComponent } from "~/icons";

import { presetIcon } from "../designPresets";
import { elementKind } from "../DesignShapeTools";

/** Its icon, and what to call it when nobody named it. */
export function designElementLook({
  elementId,
  elementType,
  elementVersion,
  look,
}: Pick<DesignElementContextRecord, "elementId" | "elementType" | "elementVersion" | "look">): {
  readonly icon: IconComponent;
  readonly label: ReturnType<typeof elementKind>["label"];
} {
  const { icon, label } = elementKind({
    id: elementId,
    parentId: null,
    order: "a",
    type: elementType,
    version: elementVersion,
    props: look === "arrow" ? { end: "arrow" } : look === "note" ? { note: "" } : {},
  });
  return { icon: elementType === "frame" ? presetIcon(look) : icon, label };
}

export const isSameDesign = (one: DesignTarget, other: DesignTarget): boolean =>
  one.type === "project"
    ? other.type === "project" && one.projectId === other.projectId
    : other.type === "thread" && one.threadId === other.threadId;
