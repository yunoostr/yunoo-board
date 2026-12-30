import { usePreventRemoveContext } from "@react-navigation/native";
import { NativeStackView } from "@react-navigation/native-stack";
import type { ComponentProps } from "react";

import { modalEnvelopeOptions } from "../../native/createV5StackNavigator.ios";
import { frameCardOptions } from "./frame-card-options";
import { FrameScreen } from "./FrameScreen.ios";
import { useFrameCanvas } from "./FrameSurface";
import type { FrameHeaderOptions } from "./header-options";

type ViewProps = ComponentProps<typeof NativeStackView>;

/**
 * The pages of the workspace as full-width cards, each with the new design's header drawn over
 * its content. UIKit still owns the slide and the swipe back; only its bar is gone.
 */
export function FrameStackView(
  props: ViewProps & { readonly routes: ViewProps["state"]["routes"] },
) {
  const { routes, ...view } = props;
  const { preventedRoutes } = usePreventRemoveContext();
  const canvas = useFrameCanvas();
  return (
    <NativeStackView
      {...view}
      state={{ ...props.state, routes, index: routes.length - 1, preloadedRoutes: [] }}
      descriptors={Object.fromEntries(
        routes.map((route, index) => {
          const descriptor = props.descriptors[route.key] ?? props.describe(route, true);
          const { options } = descriptor;
          return [
            route.key,
            {
              ...descriptor,
              options: frameCardOptions(modalEnvelopeOptions(options), {
                canvas,
                guarded: preventedRoutes[route.key]?.preventRemove === true,
              }),
              render: () => (
                <FrameScreen
                  name={route.name}
                  canGoBack={index > 0}
                  options={options as FrameHeaderOptions}
                  onBack={() => descriptor.navigation.goBack()}
                >
                  {descriptor.render()}
                </FrameScreen>
              ),
            },
          ];
        }),
      )}
    />
  );
}
