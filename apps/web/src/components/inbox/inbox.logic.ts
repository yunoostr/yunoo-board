import type { InboxItem } from "@yunoo/contracts";

export type InboxKind = InboxItem["kind"];

/** The order of the groups on the page. */
const INBOX_KIND_ORDER = [
  "between-bots",
  "pr-ready",
  "question",
  "approval",
] as const satisfies ReadonlyArray<InboxKind>;

export interface InboxGroup {
  readonly kind: InboxKind;
  readonly items: ReadonlyArray<InboxItem>;
}

/** One group per kind in `INBOX_KIND_ORDER`, each keeping the order it was given; empty ones are left out. */
export function groupInboxItems(items: ReadonlyArray<InboxItem>): ReadonlyArray<InboxGroup> {
  return INBOX_KIND_ORDER.map((kind) => ({
    kind,
    items: items.filter((item) => item.kind === kind),
  })).filter((group) => group.items.length > 0);
}

/** The item on screen: the one picked while it is still listed, else the first of the page. */
export function selectedInboxItem(
  groups: ReadonlyArray<InboxGroup>,
  selectedId: InboxItem["id"] | null,
): InboxItem | null {
  const ordered = groups.flatMap((group) => group.items);
  return ordered.find((item) => item.id === selectedId) ?? ordered[0] ?? null;
}

const RECOMMENDED_MARK = /\s*\(recommended\)/i;

export const isRecommendedOption = (label: string) => RECOMMENDED_MARK.test(label);

/** The label without the "(Recommended)" mark the agent appends. */
export const optionTitle = (label: string) => label.replace(RECOMMENDED_MARK, "").trim();

/** One group without a heading: Updates and Done list their items as they come. */
export function flatInboxGroups(items: ReadonlyArray<InboxItem>): ReadonlyArray<InboxGroup> {
  const first = items[0];
  return first === undefined ? [] : [{ kind: first.kind, items }];
}
