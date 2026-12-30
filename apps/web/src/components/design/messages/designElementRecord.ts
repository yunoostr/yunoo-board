/** An element of a design, as a message points at it. */
import {
  COMPOSER_CONTEXT_LABEL_MAX_CHARS,
  type DesignElement,
  type DesignElementContextRecord,
  type DesignTarget,
  type EnvironmentId,
} from "@yunoo/contracts";
import { toKindScopedComposerContextId } from "@yunoo/shared/composerContextReferences";
import { isDesignNote } from "@yunoo/shared/designNotes";
import type { LucideIcon } from "lucide-react";

import { presetIcon } from "../designPresets";
import { elementKind } from "../DesignShapeTools";

const KNOWN_TYPE = /^[a-z][a-z0-9-]{0,39}$/;

/** On one line and short enough for a label. Null when nothing is left to read. */
function nameOf({ props }: DesignElement): string | null {
  if (typeof props.name !== "string") return null;
  const line = props.name.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  // Cut between characters: half of one is not text.
  let name = "";
  for (const character of line) {
    if (name.length + character.length > COMPOSER_CONTEXT_LABEL_MAX_CHARS) break;
    name += character;
  }
  return name === "" ? null : name;
}

function lookOf({ type, props }: DesignElement): string | null {
  if (isDesignNote({ type, props })) return "note";
  if (type === "line" && (props.start === "arrow" || props.end === "arrow")) return "arrow";
  const { preset } = props;
  return type === "frame" && typeof preset === "string" && preset.length <= 40 ? preset : null;
}

export function designElementRecord({
  environmentId,
  design,
  element,
}: {
  readonly environmentId: EnvironmentId;
  readonly design: DesignTarget;
  readonly element: DesignElement;
}): DesignElementContextRecord {
  const elementType = KNOWN_TYPE.test(element.type) ? element.type : "element";
  const name = nameOf(element);
  const look = lookOf(element);
  return {
    version: 1,
    kind: "design-element",
    contextId: toKindScopedComposerContextId("design-element", element.id),
    label: name ?? elementType,
    environmentId,
    design,
    elementId: element.id,
    elementType,
    elementVersion: element.version,
    name,
    ...(look === null ? {} : { look }),
  };
}

/** Its icon, and what to call it when nobody named it. */
export function designElementLook({
  elementId,
  elementType,
  elementVersion,
  look,
}: Pick<DesignElementContextRecord, "elementId" | "elementType" | "elementVersion" | "look">): {
  readonly icon: LucideIcon;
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
