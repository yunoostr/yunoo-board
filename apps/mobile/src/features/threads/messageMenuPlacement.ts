/**
 * Where the menu's top edge goes, so its copy of the message lands on the message itself. Near an
 * edge the whole menu moves in instead of being cut.
 */
export function messageMenuTop(input: {
  readonly messageTop: number;
  /** What the menu shows above its copy of the message. */
  readonly aboveMessage: number;
  readonly menuHeight: number;
  readonly areaTop: number;
  readonly areaBottom: number;
}): number {
  const lowest = input.areaBottom - input.menuHeight;
  return Math.max(input.areaTop, Math.min(input.messageTop - input.aboveMessage, lowest));
}
