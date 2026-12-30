import { useNavigation } from "@react-navigation/native";
import { type ListedSpace, spaceKey, spaceRefOf } from "@yunoo/client-runtime/state/open-space";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { useEditableSpaceMachines, useOpenSpace, useSpaceView } from "../../state/spaces";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow, NdRowIcon } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { useWaitingSpaces } from "./space-inbox";
import { SpaceGlyph } from "./SpaceImage";
import { SpaceRow } from "./SpaceRows";
import { useSpaceOrder } from "./useSpaceActions";

/** The spaces to go to, and what a long press on one offers. */
export function SpacesSheet(props: { readonly open: boolean; readonly onClose: () => void }) {
  const gt = useGT();
  const navigation = useNavigation();
  const view = useSpaceView();
  const editable = useEditableSpaceMachines();
  const waiting = useWaitingSpaces(view);
  const openSpace = useOpenSpace();
  const [menuKey, setMenuKey] = useState<string | null>(null);
  // It runs once the sheet is gone: UIKit drops a page or a dialog shown while one leaves.
  const chosen = useRef<(() => void) | null>(null);
  const choose = (action: () => void) => () => {
    chosen.current = action;
    props.onClose();
  };
  const alone = view.spaces.length < 2;
  const menu = view.spaces.find((space) => spaceKey(spaceRefOf(space)) === menuKey) ?? null;
  const order = useSpaceOrder(menu?.environmentId ?? null);
  const enter = (space: ListedSpace | null) => {
    openSpace(space === null ? null : spaceRefOf(space));
    props.onClose();
  };
  // The list comes back, to see where the space went.
  const move = (space: ListedSpace, by: -1 | 1) => () => {
    setMenuKey(null);
    void order.move(space, by);
  };
  return (
    <NdSheet
      open={props.open}
      onClose={props.onClose}
      onClosed={() => {
        setMenuKey(null);
        const action = chosen.current;
        chosen.current = null;
        action?.();
      }}
      title={menu?.name ?? gt({ context: "sets of bots" })`Spaces`}
    >
      {menu === null ? (
        <>
          {view.spaces.map((space) => {
            const key = spaceKey(spaceRefOf(space));
            const current =
              alone || (view.open !== null && spaceKey(spaceRefOf(view.open)) === key);
            return (
              <SpaceRow
                key={key}
                space={space}
                among={view.spaces}
                current={current}
                waiting={!current && waiting.has(key)}
                onPress={() => (alone ? props.onClose() : enter(space))}
                {...(editable.includes(space.environmentId)
                  ? { onLongPress: () => setMenuKey(key) }
                  : {})}
              />
            );
          })}
          <View style={{ height: 14 }} />
          {alone ? null : (
            <NdRow
              leading={
                <NdRowIcon>
                  <SpaceGlyph icon="all" size={ND.icon} colorClassName="accent-nd-muted" />
                </NdRowIcon>
              }
              title={gt({ context: "shows every space at once" })`See everything together`}
              selected={view.open === null}
              trailing={
                view.open === null ? (
                  <NdIcon name="checkmark" tintColorClassName="accent-nd-text" />
                ) : undefined
              }
              onPress={() => enter(null)}
            />
          )}
          {editable.length === 0 ? null : (
            <NdRow
              icon="plus"
              title={gt({ context: "makes a space, a set of bots" })`New space`}
              onPress={choose(() => navigation.navigate("SpaceForm"))}
            />
          )}
        </>
      ) : (
        <>
          <NdRow
            icon="pencil"
            title={gt({ context: "opens the form of a space" })`Edit`}
            onPress={choose(() => navigation.navigate("SpaceForm", { space: spaceRefOf(menu) }))}
          />
          <NdRow
            icon="arrow.up"
            title={gt`Move up`}
            disabled={!order.canMove(menu, -1)}
            onPress={move(menu, -1)}
          />
          <NdRow
            icon="arrow.down"
            title={gt`Move down`}
            disabled={!order.canMove(menu, 1)}
            onPress={move(menu, 1)}
          />
          {menu.isDefault ? null : (
            <View style={{ marginTop: 14 }}>
              <NdRow
                icon="trash"
                title={gt({ context: "deletes a space" })`Delete`}
                onPress={choose(() => order.remove(menu))}
              />
            </View>
          )}
        </>
      )}
    </NdSheet>
  );
}
