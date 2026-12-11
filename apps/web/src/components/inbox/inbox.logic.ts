import type { InboxItem } from "@yunoo/contracts";

export type InboxKind = InboxItem["kind"];

/** The order of the groups when grouped by type. */
export const INBOX_KIND_ORDER = [
  "issue-plan",
  "between-bots",
  "pr-ready",
  "question",
  "approval",
  "task-done",
  "preview-ready",
] as const satisfies ReadonlyArray<InboxKind>;

export const INBOX_GROUP_BY = ["type", "bot", "project"] as const;
export type InboxGroupBy = (typeof INBOX_GROUP_BY)[number];

export interface InboxGroup {
  readonly key: string;
  readonly label: string;
  readonly items: ReadonlyArray<InboxItem>;
}

/** Groups by kind in `INBOX_KIND_ORDER`, or by bot or project in order of first appearance; each keeps the order it was given. */
export function groupInboxItems(
  items: ReadonlyArray<InboxItem>,
  groupBy: InboxGroupBy,
  labelOf: (item: InboxItem) => string,
): ReadonlyArray<InboxGroup> {
  if (groupBy === "type") {
    return INBOX_KIND_ORDER.map((kind) => {
      const inKind = items.filter((item) => item.kind === kind);
      return { key: kind, label: inKind[0] === undefined ? "" : labelOf(inKind[0]), items: inKind };
    }).filter((group) => group.items.length > 0);
  }
  const groups = new Map<string, { label: string; items: Array<InboxItem> }>();
  for (const item of items) {
    const key = (groupBy === "bot" ? item.botId : item.projectId) ?? "";
    const group = groups.get(key) ?? { label: labelOf(item), items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, group]) => ({ key, ...group }));
}

/** The item on screen: the one picked while it is still listed, else the first of the page. */
export function selectedInboxItem(
  groups: ReadonlyArray<InboxGroup>,
  selectedId: InboxItem["id"] | null,
): InboxItem | null {
  const ordered = groups.flatMap((group) => group.items);
  return ordered.find((item) => item.id === selectedId) ?? ordered[0] ?? null;
}

/** The item `step` places after `current` in the order of the page, stopping at either end. */
export function adjacentInboxItem(
  groups: ReadonlyArray<InboxGroup>,
  current: InboxItem["id"] | null,
  step: 1 | -1,
): InboxItem | null {
  const ordered = groups.flatMap((group) => group.items);
  const index = ordered.findIndex((item) => item.id === current);
  return ordered[Math.min(Math.max(index + step, 0), ordered.length - 1)] ?? null;
}

export interface InboxFilters {
  readonly bots: ReadonlyArray<string>;
  readonly projects: ReadonlyArray<string>;
  readonly types: ReadonlyArray<InboxKind>;
  readonly search: string;
}

export const hasInboxFilters = (filters: InboxFilters) =>
  filters.bots.length + filters.projects.length + filters.types.length > 0 ||
  filters.search.trim() !== "";

/** Each filter keeps what matches any of its choices; the filters and the search must all match. */
export function filterInboxItems(
  items: ReadonlyArray<InboxItem>,
  filters: InboxFilters,
  searchText: (item: InboxItem) => string,
): ReadonlyArray<InboxItem> {
  const needle = filters.search.trim().toLowerCase();
  return items.filter(
    (item) =>
      (filters.bots.length === 0 || filters.bots.includes(item.botId ?? "")) &&
      (filters.projects.length === 0 || filters.projects.includes(item.projectId)) &&
      (filters.types.length === 0 || filters.types.includes(item.kind)) &&
      (needle === "" || searchText(item).toLowerCase().includes(needle)),
  );
}

const RECOMMENDED_MARK = /\s*\(recommended\)/i;

export const isRecommendedOption = (label: string) => RECOMMENDED_MARK.test(label);

/** The label without the "(Recommended)" mark the agent appends. */
export const optionTitle = (label: string) => label.replace(RECOMMENDED_MARK, "").trim();

/** One group without a heading: Updates and Done list their items as they come. */
export function flatInboxGroups(items: ReadonlyArray<InboxItem>): ReadonlyArray<InboxGroup> {
  return items.length === 0 ? [] : [{ key: "all", label: "", items }];
}
