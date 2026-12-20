import { orderPinnedEnvironmentsFirst } from "@yunoo/client-runtime/state/presentation";
import type { EnvironmentId } from "@yunoo/contracts";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import { msg } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { m, type MessageResolver } from "../../i18n/messages";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";

export interface HomeListFilterMenuEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export function homeListFilterEnvironments(environments: ReadonlyArray<WorkspaceEnvironment>) {
  return orderPinnedEnvironmentsFirst(
    Arr.sort(
      environments
        .filter((environment) => environment.isEnabled)
        .map((environment) => ({
          environmentId: environment.environmentId,
          label: environment.environmentLabel,
          connectionState: environment.connectionState,
          isPinned: environment.isPinned,
        })),
      Order.mapInput(Order.String, (environment: { readonly label: string }) => environment.label),
    ),
    (environment) => environment.isPinned,
  );
}

export interface HomeListFilterMenuProject {
  readonly key: string;
  readonly label: string;
}

export function buildHomeListFilterMenuItems(
  props: {
    /** Left out, the menu has no environment section. */
    readonly environments?: ReadonlyArray<HomeListFilterMenuEnvironment>;
    readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
    readonly selectedEnvironmentId?: EnvironmentId | null;
    readonly selectedProjectKey: string | null;
    readonly onEnvironmentChange?: (environmentId: EnvironmentId | null) => void;
    readonly onProjectChange: (projectKey: string | null) => void;
    readonly onSelectThreads?: () => void;
  },
  resolve: MessageResolver = m,
): AppBarMenuItem[] {
  const items: AppBarMenuItem[] = props.onSelectThreads
    ? [
        {
          id: "select-threads",
          title: resolve(msg("Select threads")),
          icon: "checkmark.circle",
          onPress: props.onSelectThreads,
        },
      ]
    : [];

  const { environments, onEnvironmentChange, selectedEnvironmentId = null } = props;
  if (environments !== undefined && onEnvironmentChange !== undefined) {
    items.push({
      id: "environment",
      title: resolve(msg({ context: "filter menu heading" })`Environment`),
      items: [
        {
          id: "all-environments",
          title: resolve(msg("All environments")),
          subtitle: resolve(msg("Show threads from every environment")),
          selected: selectedEnvironmentId === null,
          onPress: () => onEnvironmentChange(null),
        },
        ...environments.map((environment) => ({
          id: `environment:${environment.environmentId}`,
          title: environment.label,
          selected: selectedEnvironmentId === environment.environmentId,
          onPress: () => onEnvironmentChange(environment.environmentId),
        })),
      ],
    });
  }

  if (props.projects.length > 0) {
    items.push({
      id: "project",
      title: resolve(msg({ context: "filter menu heading" })`Project`),
      items: [
        {
          id: "project:all",
          title: resolve(msg("All projects")),
          subtitle: resolve(msg("Show threads from every project")),
          selected: props.selectedProjectKey === null,
          onPress: () => props.onProjectChange(null),
        },
        ...props.projects.map((project) => ({
          id: `project:${project.key}`,
          title: project.label,
          selected: props.selectedProjectKey === project.key,
          onPress: () => props.onProjectChange(project.key),
        })),
      ],
    });
  }

  return items;
}
