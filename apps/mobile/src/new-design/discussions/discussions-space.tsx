import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import {
  connectionTally,
  showsEnvironmentScope,
} from "../../features/bots/environment-scope.logic";
import { useBotDirectory } from "../../state/bot-directory";
import { useEnvironmentScope } from "../../state/environment-scope";
import { FrameIconButton } from "../frame/FrameHeaderItems";
import type { FrameHeaderItem } from "../frame/header-items";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";

const IMAGE = 36;

/** What the discussions show: the only place that narrows the bots, to a server for now. */
export function useDiscussionsSpace() {
  const { environments, environmentId } = useEnvironmentScope();
  return { environmentId, environments, directory: useBotDirectory(environmentId) };
}

/** The image at the top right that says where the bots shown are, and changes it. */
function SpaceButton() {
  const gt = useGT();
  const navigation = useNavigation();
  const { environments, environmentId } = useEnvironmentScope();
  const name =
    environments.find((environment) => environment.environmentId === environmentId)?.label ??
    gt`All environments`;
  return (
    <View style={{ marginRight: 8 }}>
      <FrameIconButton
        label={gt`Environment: ${{ name }}`}
        onPress={() => navigation.navigate("EnvironmentScope")}
      >
        <View className="items-center justify-center" style={{ width: ND.touch, height: ND.touch }}>
          <View
            className="items-center justify-center bg-nd-bubble"
            style={{ width: IMAGE, height: IMAGE, borderRadius: 10 }}
          >
            <NdIcon
              name={environmentId === null ? "square.grid.2x2" : "server.rack"}
              size={20}
              tintColorClassName="accent-nd-muted"
            />
          </View>
        </View>
      </FrameIconButton>
    </View>
  );
}

/** Nothing there while there is nothing to choose. */
export function useSpaceHeaderItems(): ReadonlyArray<FrameHeaderItem> {
  const { environments } = useEnvironmentScope();
  return showsEnvironmentScope(connectionTally(environments))
    ? [{ kind: "custom", key: "space", element: <SpaceButton /> }]
    : [];
}
