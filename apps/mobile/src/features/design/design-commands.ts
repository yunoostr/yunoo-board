import type { DesignElements } from "@yunoo/client-runtime/state/design";
import type { DesignPhoneCommand } from "@yunoo/shared/designPhone";

/** What one message carries at most, in characters: a phone's browser refuses very long ones. */
const MOST = 512 * 1024;

/** What the page has to be told to go from `before` to `after`. Null for one that has nothing yet. */
export function drawingCommands(
  before: DesignElements | null,
  after: DesignElements,
): ReadonlyArray<string> {
  const changed = [...after.values()].filter((element) => before?.get(element.id) !== element);
  const deleted = [...(before?.keys() ?? [])].filter((id) => !after.has(id));
  if (before !== null && changed.length === 0 && deleted.length === 0) return [];
  const parts: Array<typeof changed> = [[]];
  let length = 0;
  for (const element of changed) {
    const size = JSON.stringify(element).length;
    if (length > 0 && length + size > MOST) {
      parts.push([]);
      length = 0;
    }
    parts.at(-1)!.push(element);
    length += size;
  }
  return parts.map((elements, index) =>
    JSON.stringify({
      type: "drawing",
      isWhole: before === null && index === 0,
      isLast: index === parts.length - 1,
      elements,
      deleted: index === 0 ? deleted : [],
    } satisfies DesignPhoneCommand),
  );
}

/** A file in base64, in parts that each decode alone. */
export function fileCommands(asset: string, base64: string): ReadonlyArray<string> {
  const parts = Math.max(1, Math.ceil(base64.length / MOST));
  return Array.from({ length: parts }, (_, part) =>
    JSON.stringify({
      type: "file",
      asset,
      part,
      parts,
      data: base64.slice(part * MOST, (part + 1) * MOST),
    } satisfies DesignPhoneCommand),
  );
}

/** Hands a message to the page. It is only ever a text there, read through its schema. */
export const commandScript = (command: string) =>
  `window.YunooDesignView?.(${JSON.stringify(command)}); true;`;
