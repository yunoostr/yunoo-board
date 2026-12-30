import type { StaticScreenProps } from "@react-navigation/native";
import type { ComponentProps } from "react";

import {
  AutomationRunScreen,
  type AutomationRunParams,
} from "../../features/automations/AutomationRunScreen";
import {
  AutomationScreen,
  type AutomationParams,
} from "../../features/automations/AutomationScreen";
import { AutomationsScreen } from "../../features/automations/AutomationsScreen";
import { CodeWorkflowScreen } from "../../features/automations/CodeWorkflowScreen";
import { useInFramePage } from "../frame/new-frame-context";
import { RowFormSurface } from "../rows/RowFormSurface";
import { AutomationPage } from "./AutomationPage";
import { AutomationsPage } from "./AutomationsPage";

/** The automations, in the design the phone shows. */
export function AutomationsRouteScreen() {
  return useInFramePage() ? <AutomationsPage /> : <AutomationsScreen />;
}

export function AutomationRouteScreen(props: StaticScreenProps<AutomationParams>) {
  return useInFramePage() ? <AutomationPage {...props} /> : <AutomationScreen {...props} />;
}

/** A run keeps its page: the new design only draws its rows. */
export function AutomationRunRouteScreen(props: StaticScreenProps<AutomationRunParams>) {
  return (
    <RowFormSurface>
      <AutomationRunScreen {...props} />
    </RowFormSurface>
  );
}

/** Neither does a workflow written in code. */
export function CodeWorkflowRouteScreen(props: ComponentProps<typeof CodeWorkflowScreen>) {
  return (
    <RowFormSurface>
      <CodeWorkflowScreen {...props} />
    </RowFormSurface>
  );
}
