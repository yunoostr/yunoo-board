import { useRef } from "react";
import { View } from "react-native";

import { NdRow } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { useFramePages } from "./frame-pages";

/** Every page of the space that is not one of the bottom icons. */
export function PagesSheet(props: { readonly open: boolean; readonly onClose: () => void }) {
  const pages = useFramePages();
  // The page slides in once the sheet is gone: UIKit drops a push made while one leaves.
  const chosen = useRef<string | null>(null);
  return (
    <NdSheet
      open={props.open}
      onClose={props.onClose}
      onClosed={() => {
        const page = pages.find((candidate) => candidate.id === chosen.current);
        chosen.current = null;
        page?.open();
      }}
    >
      {pages.map((page) => (
        <View key={page.id} style={{ marginTop: page.apart ? 14 : 0 }}>
          <NdRow
            title={page.label}
            icon={page.icon}
            trailing={page.count}
            onPress={() => {
              chosen.current = page.id;
              props.onClose();
            }}
          />
        </View>
      ))}
    </NdSheet>
  );
}
