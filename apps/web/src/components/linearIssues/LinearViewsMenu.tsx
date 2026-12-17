import type { LinearDefaultViewKey } from "@yunoo/client-runtime/linear-issues";
import type { LinearFavoriteEntry, LinearViewSections } from "@yunoo/client-runtime/linear-views";
import type { LinearCustomView, LinearWorkspace } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, EyeIcon, FolderIcon, LayersIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";

/**
 * The viewer's saved Linear views and favorites, grouped as Linear's sidebar shows them:
 * favorites with their folders, each team's views, personal views and shared views. Views of
 * projects are listed but not opened yet. Hidden views wait in their own submenu.
 */
export function LinearViewsMenu(props: {
  readonly workspace: LinearWorkspace;
  readonly sections: LinearViewSections;
  /** The saved view shown, if one is. */
  readonly current: LinearCustomView | undefined;
  readonly defaultViewNames: Readonly<Record<LinearDefaultViewKey, string>>;
  readonly onView: (view: LinearCustomView) => void;
  readonly onFavorite: (entry: LinearFavoriteEntry) => void;
  readonly onShow: (view: LinearCustomView) => void;
}) {
  const gt = useGT();
  const { workspace, sections, current } = props;
  const teams = new Map(workspace.teams.map((team) => [team.id, team]));

  /** `key` is the favorite's id when the view sits among the favorites. */
  const viewItem = (view: LinearCustomView, key: string) => (
    <MenuItem key={key} onClick={() => props.onView(view)}>
      <MenuItemLabel>{view.name}</MenuItemLabel>
      {current?.id === view.id ? (
        <CheckIcon aria-label={gt`Shown`} className="ms-auto" />
      ) : view.shared ? null : (
        <MenuItemDetail>
          <T>Personal</T>
        </MenuItemDetail>
      )}
    </MenuItem>
  );
  const favoriteName = (entry: Exclude<LinearFavoriteEntry, { kind: "view" | "folder" }>) => {
    switch (entry.kind) {
      case "builtIn": {
        const name = props.defaultViewNames[entry.viewType];
        const team = entry.teamId === null ? undefined : teams.get(entry.teamId);
        return team === undefined ? name : `${team.name} › ${name}`;
      }
      case "project":
        return (
          workspace.projects.find((project) => project.id === entry.projectId)?.name ?? gt`Project`
        );
      case "cycle": {
        const cycle = workspace.cycles.find((candidate) => candidate.id === entry.cycleId);
        return (
          cycle?.name ?? (cycle === undefined ? gt`Cycle` : gt`Cycle ${{ number: cycle.number }}`)
        );
      }
    }
  };
  const favoriteItem = (entry: LinearFavoriteEntry): ReactNode => {
    switch (entry.kind) {
      case "view":
        return viewItem(entry.view, entry.id);
      case "folder":
        return (
          <MenuSub key={entry.id}>
            <MenuSubTrigger>
              <FolderIcon aria-hidden />
              <MenuItemLabel>{entry.name}</MenuItemLabel>
            </MenuSubTrigger>
            <MenuSubPopup className="max-h-80">{entry.entries.map(favoriteItem)}</MenuSubPopup>
          </MenuSub>
        );
      default:
        return (
          <MenuItem key={entry.id} onClick={() => props.onFavorite(entry)}>
            <MenuItemLabel>{favoriteName(entry)}</MenuItemLabel>
          </MenuItem>
        );
    }
  };

  const groups: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly body: ReactNode;
  }> = [
    ...(sections.favorites.length === 0
      ? []
      : [{ key: "favorites", title: gt`Favorites`, body: sections.favorites.map(favoriteItem) }]),
    ...sections.teams.map((entry) => ({
      key: `team:${entry.teamId}`,
      title: teams.get(entry.teamId)?.name ?? gt`Team`,
      body: entry.views.map((view) => viewItem(view, view.id)),
    })),
    ...(sections.personal.length === 0
      ? []
      : [
          {
            key: "personal",
            title: gt`My views`,
            body: sections.personal.map((view) => viewItem(view, view.id)),
          },
        ]),
    ...(sections.shared.length === 0
      ? []
      : [
          {
            key: "shared",
            title: gt`Shared views`,
            body: sections.shared.map((view) => viewItem(view, view.id)),
          },
        ]),
    ...(sections.projects.length === 0
      ? []
      : [
          {
            key: "projects",
            title: gt`Project views`,
            body: sections.projects.map((view) => (
              <MenuItem key={view.id} disabled>
                <MenuItemLabel>{view.name}</MenuItemLabel>
                <MenuItemDetail>
                  <T>Not yet in Yunoo</T>
                </MenuItemDetail>
              </MenuItem>
            )),
          },
        ]),
  ];

  return (
    <Menu>
      <MenuTrigger
        aria-label={
          current === undefined ? gt`Linear views` : gt`Linear views: ${{ name: current.name }}`
        }
        render={<Button variant={current === undefined ? "outline" : "secondary"} size="sm" />}
        data-testid="linear-views-menu"
      >
        <LayersIcon aria-hidden />
        <span className="max-w-48 truncate">{current?.name ?? gt`Views`}</span>
        <ChevronDownIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-[min(32rem,70vh)] min-w-56">
        {groups.length === 0 ? (
          <MenuItem disabled>
            <MenuItemLabel>
              <T>No saved views in this workspace</T>
            </MenuItemLabel>
          </MenuItem>
        ) : (
          groups.map((group, index) => (
            <MenuGroup key={group.key}>
              {index === 0 ? null : <MenuSeparator />}
              <MenuGroupLabel>{group.title}</MenuGroupLabel>
              {group.body}
            </MenuGroup>
          ))
        )}
        {sections.hidden.length === 0 ? null : (
          <>
            <MenuSeparator />
            <MenuSub>
              <MenuSubTrigger>
                <EyeIcon aria-hidden />
                <MenuItemLabel>{gt`Hidden views (${{ count: sections.hidden.length }})`}</MenuItemLabel>
              </MenuSubTrigger>
              <MenuSubPopup className="max-h-80">
                <MenuGroup>
                  <MenuGroupLabel>
                    <T>Pick one to show it again</T>
                  </MenuGroupLabel>
                  {sections.hidden.map((view) => (
                    <MenuItem key={view.id} onClick={() => props.onShow(view)}>
                      <MenuItemLabel>{view.name}</MenuItemLabel>
                    </MenuItem>
                  ))}
                </MenuGroup>
              </MenuSubPopup>
            </MenuSub>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}
