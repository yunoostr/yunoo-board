import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import {
  useEditableSpaceMachines,
  useIsSpaceAway,
  useKeepSpaces,
  useRepairSpaces,
  useSpaceView,
} from "../../state/spaces";
import { FrameIconButton } from "../frame/FrameHeaderItems";
import type { FrameHeaderItem } from "../frame/header-items";
import { ND } from "../metrics";
import { NoSpaceImage, SpaceImage } from "./SpaceImage";
import { SpacesSheet } from "./SpacesSheet";

const IMAGE = 36;

/** The picture at the top right that says which space is open, and opens the others. */
function SpaceButton() {
  const gt = useGT();
  const view = useSpaceView();
  const isSpaceAway = useIsSpaceAway();
  const [choosing, setChoosing] = useState(false);
  const alone = view.spaces.length < 2;
  const name =
    view.open?.name ?? gt({ context: "every space at once, a choice among the spaces" })`All`;
  return (
    <View style={{ marginRight: 8 }}>
      <FrameIconButton
        label={alone ? gt`Your spaces` : gt`Space: ${{ space: name }}. Change space`}
        onPress={() => setChoosing(true)}
      >
        <View className="items-center justify-center" style={{ width: ND.touch, height: ND.touch }}>
          {view.open === null ? (
            <NoSpaceImage all={!alone} size={IMAGE} />
          ) : (
            <SpaceImage space={view.open} size={IMAGE} away={isSpaceAway(view.open)} />
          )}
        </View>
      </FrameIconButton>
      <SpacesSheet open={choosing} onClose={() => setChoosing(false)} />
    </View>
  );
}

/** Nothing there while there is one space and this phone cannot make another. */
export function useSpaceHeaderItems(): ReadonlyArray<FrameHeaderItem> {
  useKeepSpaces();
  useRepairSpaces();
  const view = useSpaceView();
  const editable = useEditableSpaceMachines();
  return view.spaces.length > 1 || editable.length > 0
    ? [{ kind: "custom", key: "space", element: <SpaceButton /> }]
    : [];
}
