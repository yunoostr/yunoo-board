import { useRef } from "react";
import { Pressable, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { ND } from "../metrics";
import { NdText } from "../NdText";
import { BottomSheet } from "./BottomSheet";
import { useFramePages, type FramePage } from "./frame-pages";
import { lineStroke } from "./line-stroke";

const ROW_SIDE = ND.bubbleGutter + 4;

function PageRow(props: { readonly page: FramePage; readonly onPress: () => void }) {
  const { page } = props;
  const { color } = useResolveClassNames("text-nd-muted");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={page.label}
      accessibilityValue={page.count === undefined ? undefined : { text: page.count }}
      onPress={props.onPress}
      className="flex-row items-center active:opacity-55"
      style={{
        minHeight: ND.row,
        gap: ND.rowGap,
        paddingHorizontal: ROW_SIDE,
        paddingVertical: 7,
        marginTop: page.apart ? 14 : 0,
      }}
    >
      <View className="items-center" style={{ width: ND.iconColumn }}>
        <page.icon size={ND.icon} color={color} strokeWidth={lineStroke(ND.icon)} />
      </View>
      <NdText className="min-w-0 flex-1" numberOfLines={1}>
        {page.label}
      </NdText>
      {page.count === undefined ? null : (
        <NdText size="secondary" className="text-nd-faint">
          {page.count}
        </NdText>
      )}
    </Pressable>
  );
}

/** Every page of the space that is not one of the bottom icons. */
export function PagesSheet(props: { readonly open: boolean; readonly onClose: () => void }) {
  const pages = useFramePages();
  // The page slides in once the sheet is gone: UIKit drops a push made while one leaves.
  const chosen = useRef<string | null>(null);
  return (
    <BottomSheet
      open={props.open}
      onClose={props.onClose}
      onClosed={() => {
        const page = pages.find((candidate) => candidate.id === chosen.current);
        chosen.current = null;
        page?.open();
      }}
    >
      {pages.map((page) => (
        <PageRow
          key={page.id}
          page={page}
          onPress={() => {
            chosen.current = page.id;
            props.onClose();
          }}
        />
      ))}
    </BottomSheet>
  );
}
