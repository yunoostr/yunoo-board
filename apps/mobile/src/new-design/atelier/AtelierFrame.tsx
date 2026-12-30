import { useNavigation } from "@react-navigation/native";
import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";

/** A page of the Atelier: its bar, what scrolls, and what stays under it. */
export function AtelierFrame(props: {
  readonly title: string;
  readonly menus?: ReadonlyArray<AppBarMenu>;
  readonly foot?: ReactNode;
  readonly children: ReactNode;
}) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { foot, menus } = props;
  return (
    <>
      <AppBar
        title={props.title}
        onBack={() => navigation.goBack()}
        {...(menus === undefined ? {} : { menus })}
      />
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingBottom: 24 + (foot === undefined || foot === null ? insets.bottom : 0),
        }}
      >
        {props.children}
      </ScreenScrollView>
      {foot}
    </>
  );
}
