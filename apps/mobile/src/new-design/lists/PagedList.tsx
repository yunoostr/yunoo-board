import { LegendList } from "@legendapp/list/react-native";
import type { ListLine } from "@yunoo/client-runtime/list-groups";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { RefreshControl } from "../../components/ui/RefreshControl";
import type { PagedListView } from "../../features/layout/workspace/paged-list-view";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { ND } from "../metrics";
import { NdPill } from "../NdPill";
import { NdSectionTitle } from "../NdRow";
import { NdText } from "../NdText";

/** What could not be read, above the rows. */
export function ListNotice(props: { readonly children: string }) {
  return (
    <NdText
      selectable
      size="secondary"
      className="text-nd-muted"
      style={{ paddingHorizontal: ND.gutter, paddingVertical: 6 }}
    >
      {props.children}
    </NdText>
  );
}

function ListFoot(props: { readonly view: Omit<PagedListView, "listRef">; readonly more: string }) {
  const gt = useGT();
  const { view } = props;
  if (view.loadingMore)
    return (
      <View className="items-center py-5">
        <AppActivityIndicator colorClassName="accent-nd-muted" accessibilityLabel={gt`Loading…`} />
      </View>
    );
  if (view.loadMoreError === null && !view.hasMore) return null;
  return (
    <View style={{ gap: 8, paddingHorizontal: ND.bubbleGutter, paddingVertical: 16 }}>
      {view.loadMoreError ? (
        <NdText size="secondary" className="text-center text-nd-muted">
          {view.loadMoreError}
        </NdText>
      ) : null}
      {/* A filtered page can be too short to scroll, which leaves nothing to reach the end of. */}
      <NdPill
        label={view.loadMoreError === null ? props.more : gt`Try again`}
        onPress={() => view.loadMore(view.loadMoreError !== null)}
      />
    </View>
  );
}

/** Rows under the titles of their groups, in one list that draws only what is on the screen. */
export function PagedList<Item, Group extends string>(props: {
  readonly view: PagedListView;
  readonly lines: ReadonlyArray<ListLine<Item, Group>>;
  readonly itemKey: (item: Item) => string;
  readonly groupTitle: (group: Group) => string;
  readonly renderItem: (item: Item) => ReactNode;
  /** Redraws the rows when it changes, for what a row reads outside its item. */
  readonly extraData?: unknown;
  readonly notices?: ReactNode;
  /** The label of the button that reads the next page. */
  readonly more: string;
  /** Keeps the rows on screen in place while others come in above them. */
  readonly keepPosition?: boolean;
}) {
  // Taken out of the view: the compiler gives up on an object that is read next to its ref.
  const { listRef, ...view } = props.view;
  return (
    <LegendList
      ref={listRef}
      className="flex-1 bg-nd-canvas"
      data={props.lines}
      extraData={props.extraData}
      keyExtractor={(line) =>
        line.kind === "title" ? `title:${line.group}` : props.itemKey(line.item)
      }
      getItemType={(line) => line.kind}
      estimatedItemSize={ND.tallRow}
      drawDistance={1_000}
      maintainVisibleContentPosition={props.keepPosition === true}
      onEndReached={() => view.loadMore()}
      onEndReachedThreshold={0.5}
      refreshControl={
        <RefreshControl
          refreshing={view.refreshing}
          onRefresh={view.onRefresh}
          // The list already accounts for the navigation header in its content inset.
          progressViewOffset={Platform.OS === "ios" ? 60 : undefined}
        />
      }
      alwaysBounceVertical
      showsVerticalScrollIndicator={false}
      recycleItems
      renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
      contentInsetAdjustmentBehavior="never"
      contentInset={Platform.OS === "ios" ? { top: view.contentTopInset } : undefined}
      initialScrollOffset={
        view.initialScrollOffset > 0 ? view.initialScrollOffset - view.contentTopInset : undefined
      }
      contentContainerStyle={{ paddingTop: 8, paddingBottom: view.bottom }}
      onScroll={(event) => view.recordScroll(event.nativeEvent.contentOffset.y)}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      renderItem={({ item: line }) =>
        line.kind === "title" ? (
          <NdSectionTitle first={line.first}>{props.groupTitle(line.group)}</NdSectionTitle>
        ) : (
          props.renderItem(line.item)
        )
      }
      ListHeaderComponent={<>{props.notices}</>}
      ListFooterComponent={<ListFoot view={view} more={props.more} />}
      ListEmptyComponent={
        view.loading ? (
          <View className="items-center py-12">
            <AppActivityIndicator colorClassName="accent-nd-muted" />
          </View>
        ) : (
          <View style={{ gap: 6, paddingHorizontal: ND.gutter, paddingVertical: 48 }}>
            <NdText weight="semibold" className="text-center">
              {view.empty.title}
            </NdText>
            <NdText size="secondary" className="text-center text-nd-muted">
              {view.empty.detail}
            </NdText>
          </View>
        )
      }
    />
  );
}
