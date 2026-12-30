/** The lines of the request that always stay in sight over its answers. */
const KEPT_LINES = 3;
/** Never less than this for the answers: a button to press, or to scroll from. */
const LEAST = 88;

/**
 * How tall the answers can be. With the largest text on a small phone they would cover the whole
 * conversation, and the request could never be read: past this they scroll instead.
 */
export function answersRoom(room: number, lineHeight: number): number {
  "worklet";
  return Math.max(LEAST, room - KEPT_LINES * lineHeight);
}
