import type { MenuView } from "@react-native-menu/menu";
import { act, type ComponentProps, type ReactElement, type ReactNode } from "react";
import type { PressableProps } from "react-native";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { Menu } from "../components/ui/Menu";
import { NdBotRow, NdRow } from "./NdRow";

const native = vi.hoisted(
  (): { menu: ComponentProps<typeof MenuView> | null; row: PressableProps | null } => ({
    menu: null,
    row: null,
  }),
);
const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => props.children);

vi.mock("react-native", () => ({
  View: Box,
  Pressable: (props: PressableProps & { readonly children?: ReactNode }) => {
    native.row = props;
    return props.children;
  },
}));
vi.mock("@react-native-menu/menu", () => ({
  MenuView: (props: ComponentProps<typeof MenuView>) => {
    native.menu = props;
    return props.children;
  },
}));
vi.mock("uniwind", () => ({ withUniwind: (component: ReactNode) => component }));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));
vi.mock("../features/development/perf-probe-hooks", () => ({ perfProbe: null }));
vi.mock("./NdIcon", () => ({ NdIcon: () => null }));
vi.mock("./NdText", () => ({ NdText: Box }));
vi.mock("./useLargeText", () => ({ useLargeText: () => false }));

const rows: ReadonlyArray<[string, (onPress: () => void) => ReactElement]> = [
  ["a row", (onPress) => <NdRow title="Opening hours" onPress={onPress} />],
  ["a bot's row", (onPress) => <NdBotRow face={null} name="Nour" line="Done" onPress={onPress} />],
];

it.each(rows)("opens %s again after its menu was opened and closed", async (_name, row) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const open = vi.fn();
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <Menu shouldOpenOnLongPress actions={[]} onPressAction={() => undefined}>
        {row(open)}
      </Menu>,
    ),
  );
  const touch = { nativeEvent: { identifier: 1 }, persist: () => undefined };
  const start = () => {
    if (native.row?.onTouchStart) Reflect.apply(native.row.onTouchStart, undefined, [touch]);
  };
  const release = () => Reflect.apply(native.row!.onPress!, undefined, [touch]);

  start();
  native.menu!.onOpenMenu?.();
  native.menu!.onCloseMenu?.();
  release();
  expect(open).not.toHaveBeenCalled();

  start();
  release();
  expect(open).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});
