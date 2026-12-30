import {
  type ListedSpace,
  sameSpace,
  spaceKey,
  spaceRefOf,
} from "@yunoo/client-runtime/state/open-space";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { useIsSpaceAway, useSpaceView } from "../../state/spaces";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow, NdRowIcon } from "../NdRow";
import { NdText } from "../NdText";
import { SpaceGlyph, SpaceImage } from "./SpaceImage";
import { machinesToName } from "./spaces.logic";
import type { useBotSpaceMoves } from "./useSpaceActions";

/** One space among those to choose from. */
export function SpaceRow(props: {
  readonly space: ListedSpace;
  readonly current: boolean;
  /** Something waits for the person there. */
  readonly waiting?: boolean;
  readonly onPress: () => void;
  readonly onLongPress?: () => void;
}) {
  const gt = useGT();
  const { space, current, waiting } = props;
  const view = useSpaceView();
  const labels = useSavedEnvironmentLabels();
  const away = useIsSpaceAway()(space);
  const details = [...(away ? [gt`Disconnected`] : []), ...machinesToName(view, space, labels)];
  return (
    <NdRow
      tall
      muted={away}
      leading={<SpaceImage space={space} size={ND.rowFace} away={away} />}
      title={space.name}
      {...(details.length === 0 ? {} : { subtitle: details.join(" · ") })}
      selected={current}
      accessibilityLabel={[
        space.name,
        ...details,
        ...(waiting ? [gt({ context: "a space where a decision waits" })`waiting for you`] : []),
      ].join(", ")}
      trailing={
        current ? (
          <NdIcon name="checkmark" tintColorClassName="accent-nd-text" />
        ) : waiting ? (
          <View className="rounded-full bg-nd-attention" style={{ width: 10, height: 10 }} />
        ) : undefined
      }
      onPress={props.onPress}
      {...(props.onLongPress === undefined ? {} : { onLongPress: props.onLongPress })}
    />
  );
}

/** "Change space" in the menu of a bot. */
export function ChangeSpaceRow(props: { readonly onPress: () => void }) {
  const gt = useGT();
  return (
    <NdRow
      leading={
        <NdRowIcon>
          <SpaceGlyph icon="spaces" size={ND.icon} colorClassName="accent-nd-muted" />
        </NdRowIcon>
      }
      title={gt({ context: "moves a bot to another space, a set of bots" })`Change space`}
      onPress={props.onPress}
    />
  );
}

/** The spaces a bot can go in, in its menu. */
export function BotSpaceRows(props: {
  readonly moves: NonNullable<ReturnType<typeof useBotSpaceMoves>>;
  readonly onChoose: (space: ListedSpace) => void;
}) {
  const gt = useGT();
  const { spaces, current } = props.moves;
  return (
    <>
      {spaces.map((space) => (
        <SpaceRow
          key={spaceKey(spaceRefOf(space))}
          space={space}
          current={sameSpace(spaceRefOf(space), current)}
          onPress={() => props.onChoose(space)}
        />
      ))}
      <NdText
        size="secondary"
        className="text-nd-muted"
        style={{ paddingHorizontal: ND.gutter, paddingTop: 8, paddingBottom: 4 }}
      >
        {gt({ context: "under the spaces a bot can go in" })`Its threads go with it.`}
      </NdText>
    </>
  );
}
