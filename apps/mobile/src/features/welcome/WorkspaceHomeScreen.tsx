import { StackActions, useNavigation } from "@react-navigation/native";
import { useEffect, useRef } from "react";

import { useWorkspaceEnvironments } from "../../state/workspace";
import { WorkspaceRootScreen } from "../layout/workspace/WorkspaceRootScreen";
import { WelcomeScreen } from "./WelcomeScreen";
import { useShowsWelcome } from "./useShowsWelcome";

export function WorkspaceHomeScreen() {
  const navigation = useNavigation();
  const environmentCount = useWorkspaceEnvironments().length;
  const previousCount = useRef(environmentCount);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- removing the last environment closes the Settings pages stacked above Home, so the welcome screen is what shows
  useEffect(() => {
    if (
      previousCount.current > 0 &&
      environmentCount === 0 &&
      (navigation.getState()?.index ?? 0) > 0
    ) {
      navigation.dispatch(StackActions.popToTop());
    }
    previousCount.current = environmentCount;
  }, [environmentCount, navigation]);

  return useShowsWelcome() ? <WelcomeScreen /> : <WorkspaceRootScreen />;
}
