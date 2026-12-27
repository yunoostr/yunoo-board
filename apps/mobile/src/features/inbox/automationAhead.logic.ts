import type { AutomationInboxChange } from "@yunoo/contracts";

/** A change of an item, with how many times it is made: only comments are counted. */
export interface CountedChange extends AutomationInboxChange {
  readonly count: number;
}

const isSameChange = (left: AutomationInboxChange, right: AutomationInboxChange) =>
  left.value === right.value &&
  left.unsure === right.unsure &&
  left.blocked === right.blocked &&
  (left.already === right.already || right.already === undefined);

/**
 * The changes of one item, its comments told once with their number. A change made again, with
 * nothing else set in between, is told once.
 */
const countedChanges = (changes: ReadonlyArray<AutomationInboxChange>) => {
  const counted: Array<CountedChange> = [];
  for (const change of changes) {
    const isComment = change.action === "comment";
    const at = counted.findLastIndex(
      (each) =>
        each.action === change.action &&
        (!isComment || (each.unsure === change.unsure && each.blocked === change.blocked)),
    );
    const same = counted[at];
    if (same !== undefined && isComment) counted[at] = { ...same, count: same.count + 1 };
    else if (same === undefined || !isSameChange(same, change)) {
      counted.push({ ...change, count: 1 });
    }
  }
  return counted;
};

/** The changes of one item, a line for those that go together: what was already so stands apart. */
export function changeLines(
  changes: ReadonlyArray<AutomationInboxChange>,
): ReadonlyArray<ReadonlyArray<CountedChange>> {
  const lines: Array<Array<CountedChange>> = [];
  for (const change of countedChanges(changes)) {
    const line = lines.at(-1);
    if (line !== undefined && line[0]?.already === change.already) line.push(change);
    else lines.push([change]);
  }
  return lines;
}

/** Whether an address given by a service opens in a browser. */
export const isWebAddress = (url: string) => /^https?:\/\//i.test(url);
