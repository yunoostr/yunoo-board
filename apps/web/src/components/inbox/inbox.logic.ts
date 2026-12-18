import { doneInboxItems, inboxUpdates, pendingInboxItems } from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentId, InboxItem } from "@yunoo/contracts";

export type InboxKind = InboxItem["kind"];

/** An item with the environment it lives on: item ids are only unique within one environment. */
export interface EnvironmentInboxItem {
  readonly environmentId: EnvironmentId;
  readonly item: InboxItem;
}

const newestFirst = (left: EnvironmentInboxItem, right: EnvironmentInboxItem) =>
  right.item.createdAt.localeCompare(left.item.createdAt);
const latestDoneFirst = (left: EnvironmentInboxItem, right: EnvironmentInboxItem) =>
  (right.item.doneAt ?? "").localeCompare(left.item.doneAt ?? "");

/**
 * The lists of every environment as one page: decisions waiting and updates newest first, decisions
 * taken the latest first, as inside one environment. Items that tie keep the order of the
 * environments, then their own.
 */
export function mergeEnvironmentInbox(
  lists: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly items: ReadonlyArray<InboxItem>;
  }>,
) {
  const tag = (pick: (items: ReadonlyArray<InboxItem>) => ReadonlyArray<InboxItem>) =>
    lists.flatMap(({ environmentId, items }) =>
      pick(items).map((item): EnvironmentInboxItem => ({ environmentId, item })),
    );
  return {
    /** Decisions waiting. */
    items: tag(pendingInboxItems).sort(newestFirst),
    updates: tag(inboxUpdates).sort(newestFirst),
    done: tag(doneInboxItems).sort(latestDoneFirst),
    /** True when the items of the three lists come from more than one environment. */
    multipleEnvironments: lists.filter(({ items }) => items.length > 0).length > 1,
  };
}

/** The pair that tells an item from every other, across environments. */
export interface InboxItemRef {
  readonly environmentId: EnvironmentId;
  readonly id: InboxItem["id"];
}

export const inboxItemRef = (entry: EnvironmentInboxItem): InboxItemRef => ({
  environmentId: entry.environmentId,
  id: entry.item.id,
});

export const isInboxItemRef = (entry: EnvironmentInboxItem, ref: InboxItemRef | null) =>
  ref !== null && entry.environmentId === ref.environmentId && entry.item.id === ref.id;

/** A decision sent and not yet published by the server: the item reads as done meanwhile. */
export interface SentInboxDecision extends InboxItemRef {
  readonly outcome: NonNullable<InboxItem["outcome"]>;
  readonly doneAt: string;
}

/** Items just answered, as done; the server's own decision (same id, already done) wins. */
export const withSentDecisions = (
  environmentId: EnvironmentId,
  items: ReadonlyArray<InboxItem>,
  sent: ReadonlyArray<SentInboxDecision>,
): ReadonlyArray<InboxItem> =>
  sent.length === 0
    ? items
    : items.map((item) => {
        const decision = sent.find((d) => d.environmentId === environmentId && d.id === item.id);
        return decision === undefined || item.doneAt !== null
          ? item
          : { ...item, doneAt: decision.doneAt, outcome: decision.outcome };
      });

/** One string for an id of an environment, for filters and group keys that hold strings. */
export const environmentKey = (environmentId: EnvironmentId, id: string) =>
  `${environmentId}/${id}`;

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
  readonly items: ReadonlyArray<EnvironmentInboxItem>;
}

/** Groups by kind in `INBOX_KIND_ORDER`, or by bot or project in order of first appearance; each keeps the order it was given. */
export function groupInboxItems(
  entries: ReadonlyArray<EnvironmentInboxItem>,
  groupBy: InboxGroupBy,
  labelOf: (entry: EnvironmentInboxItem) => string,
): ReadonlyArray<InboxGroup> {
  if (groupBy === "type") {
    return INBOX_KIND_ORDER.map((kind) => {
      const inKind = entries.filter((entry) => entry.item.kind === kind);
      return { key: kind, label: inKind[0] === undefined ? "" : labelOf(inKind[0]), items: inKind };
    }).filter((group) => group.items.length > 0);
  }
  const groups = new Map<string, { label: string; items: Array<EnvironmentInboxItem> }>();
  for (const entry of entries) {
    const id = groupBy === "bot" ? entry.item.botId : entry.item.projectId;
    const key = id === null ? "" : environmentKey(entry.environmentId, id);
    const group = groups.get(key) ?? { label: labelOf(entry), items: [] };
    group.items.push(entry);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, group]) => ({ key, ...group }));
}

/** The item on screen: the one picked while it is still listed, else the first of the page. */
export function selectedInboxItem(
  groups: ReadonlyArray<InboxGroup>,
  selected: InboxItemRef | null,
): EnvironmentInboxItem | null {
  const ordered = groups.flatMap((group) => group.items);
  return ordered.find((entry) => isInboxItemRef(entry, selected)) ?? ordered[0] ?? null;
}

/** The item `step` places after `current` in the order of the page, stopping at either end. */
export function adjacentInboxItem(
  groups: ReadonlyArray<InboxGroup>,
  current: InboxItemRef | null,
  step: 1 | -1,
): EnvironmentInboxItem | null {
  const ordered = groups.flatMap((group) => group.items);
  const index = ordered.findIndex((entry) => isInboxItemRef(entry, current));
  return ordered[Math.min(Math.max(index + step, 0), ordered.length - 1)] ?? null;
}

/** `bots` and `projects` hold `environmentKey`s. */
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
  entries: ReadonlyArray<EnvironmentInboxItem>,
  filters: InboxFilters,
  searchText: (entry: EnvironmentInboxItem) => string,
): ReadonlyArray<EnvironmentInboxItem> {
  const needle = filters.search.trim().toLowerCase();
  return entries.filter(
    ({ environmentId, item }) =>
      (filters.bots.length === 0 ||
        (item.botId !== null &&
          filters.bots.includes(environmentKey(environmentId, item.botId)))) &&
      (filters.projects.length === 0 ||
        filters.projects.includes(environmentKey(environmentId, item.projectId))) &&
      (filters.types.length === 0 || filters.types.includes(item.kind)) &&
      (needle === "" || searchText({ environmentId, item }).toLowerCase().includes(needle)),
  );
}

const RECOMMENDED_MARK = /\s*\(recommended\)/i;

export const isRecommendedOption = (label: string) => RECOMMENDED_MARK.test(label);

/** The label without the "(Recommended)" mark the agent appends. */
export const optionTitle = (label: string) => label.replace(RECOMMENDED_MARK, "").trim();

/** One group without a heading: Updates and Done list their items as they come. */
export function flatInboxGroups(
  items: ReadonlyArray<EnvironmentInboxItem>,
): ReadonlyArray<InboxGroup> {
  return items.length === 0 ? [] : [{ key: "all", label: "", items }];
}
