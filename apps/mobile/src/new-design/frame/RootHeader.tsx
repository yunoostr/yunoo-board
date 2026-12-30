import { useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { WorkspaceConnectionTitle } from "../../features/home/WorkspaceConnectionTitle";
import { ND } from "../metrics";
import { NdFade } from "../NdFade";
import { NdText } from "../NdText";
import { FrameHeaderItems } from "./FrameHeaderItems";
import type { FrameHeaderItem } from "./header-items";
import { BackButton, FrameSearchField, type FrameSearch } from "./PageHeader";

/** The large title of Discussions and of the Inbox, with what the list offers on its right. */
export function RootHeader(props: {
  readonly title: string;
  /** The connection status takes the title's place while there is one, and opens this. */
  readonly onOpenEnvironments: () => void;
  /** Takes the title's place while it is open; the list has the button that opens it. */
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
        paddingRight: insets.right + (search?.open && !props.items?.length ? ND.gutter - 6 : 8),
      }}
    >
      <View className="flex-row items-center" style={{ minHeight: ND.rootHeader, paddingTop: 8 }}>
        {search?.open ? (
          <>
            <BackButton label={gt`Close search`} onPress={search.onClose} />
            <FrameSearchField>{search.field}</FrameSearchField>
          </>
        ) : (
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
        )}
        <FrameHeaderItems items={props.items ?? []} />
      </View>
      <NdFade edge="top" />
    </View>
  );
}
