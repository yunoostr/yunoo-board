import type { LegendListRef } from "@legendapp/list/react-native";
import type { RefObject } from "react";

/** The paging and scrolling of a workspace list, for a page that draws it its own way. */
export interface PagedListView {
  readonly listRef: RefObject<LegendListRef | null>;
  /** Nothing has answered yet. */
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly loadMore: (retry?: boolean) => void;
  readonly loadingMore: boolean;
  /** Set when the next page failed, empty when it did not say why. */
  readonly loadMoreError: string | null;
  readonly hasMore: boolean;
  readonly empty: { readonly title: string; readonly detail: string };
  readonly contentTopInset: number;
  readonly initialScrollOffset: number;
  readonly recordScroll: (offset: number) => void;
  /** The room to keep under the last row. */
  readonly bottom: number;
}
