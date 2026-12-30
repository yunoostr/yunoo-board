import { useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { WorkspaceConnectionTitle } from "../../features/home/WorkspaceConnectionTitle";
import { useThreadSearchHistory } from "../../features/home/useThreadSearchHistory";
import {
  workspaceListFilterIcon,
  type WorkspaceListHeaderProps,
} from "../../features/layout/workspace/WorkspaceListHeader.types";
import { useWorkspaceConnectionState } from "../../state/workspace";
import { ND } from "../metrics";
import { NdText } from "../NdText";
import { FrameHeaderItems, FrameIconButton } from "./FrameHeaderItems";
import { FrameIcon } from "./FrameIcon";
import type { FrameHeaderItem } from "./header-items";
import { ListFade } from "./ListFade";
import { FrameSearchField, searchItem, type FrameSearch } from "./PageHeader";
import { useFrameSearchField } from "./useFrameSearchField";

/** The large title of Discussions and of the Inbox, with what the list offers on its right. */
export function RootHeader(props: {
  readonly title: string;
  /** The connection status takes the title's place while there is one, and opens this. */
  readonly onOpenEnvironments: () => void;
  readonly search?: FrameSearch;
  readonly items?: ReadonlyArray<FrameHeaderItem>;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { search } = props;
  return (
    <View
      className="z-10"
      style={{
        paddingTop: insets.top,
        paddingLeft: insets.left + (search?.open ? 6 : ND.gutter),
        paddingRight: insets.right + (search?.open ? ND.gutter - 6 : 8),
      }}
    >
      <View className="flex-row items-center" style={{ minHeight: ND.rootHeader, paddingTop: 8 }}>
        {search?.open ? (
          <>
            <FrameIconButton label={gt`Close search`} onPress={search.onClose}>
              <View
                className="items-center justify-center"
                style={{ width: ND.touch, height: ND.touch }}
              >
                <FrameIcon icon={{ type: "symbol", name: "chevron.left" }} size={ND.backIcon} />
              </View>
            </FrameIconButton>
            <FrameSearchField>{search.field}</FrameSearchField>
          </>
        ) : (
          <>
            <View className="min-w-0 flex-1 items-start">
              <WorkspaceConnectionTitle
                size="pageTitle"
                onPress={props.onOpenEnvironments}
                brand={
                  <NdText
                    size="rootTitle"
                    accessibilityRole="header"
                    maxFontSizeMultiplier={1.2}
                    numberOfLines={1}
                  >
                    {props.title}
                  </NdText>
                }
              />
            </View>
            <FrameHeaderItems
              items={[...(search ? [searchItem(search)] : []), ...(props.items ?? [])]}
            />
          </>
        )}
      </View>
      <ListFade edge="top" />
    </View>
  );
}

type DiscussionsHeaderProps = Pick<WorkspaceListHeaderProps, "onOpenEnvironments"> &
  Required<Pick<WorkspaceListHeaderProps, "search" | "filter">>;

/** The header of the list of discussions: today's search, its history and its filters. */
export function DiscussionsHeader(props: DiscussionsHeaderProps) {
  const gt = useGT();
  const { search: list, filter } = props;
  const { hasConnections } = useWorkspaceConnectionState();
  // A past search opens the field, which shows as long as it has text.
  const history = useThreadSearchHistory(list.onChangeText, () => list.onChangeText(""));
  const search = useFrameSearchField({
    tab: "bots",
    ...list,
    onSettle: history.remember,
  });
  const items: ReadonlyArray<FrameHeaderItem> = hasConnections
    ? [
        {
          kind: "menu",
          key: "filter",
          label: gt`Filter threads`,
          icon: { type: "symbol", name: workspaceListFilterIcon(filter.customized) },
          items: [
            ...filter.items,
            ...(history.menu
              ? [{ id: "search-history", title: history.menu.title, items: history.menu.items }]
              : []),
          ],
        },
      ]
    : [];
  return (
    <RootHeader
      title={gt({ context: "screen title, list of conversations with bots" })`Chats`}
      onOpenEnvironments={props.onOpenEnvironments}
      search={search}
      items={items}
    />
  );
}
