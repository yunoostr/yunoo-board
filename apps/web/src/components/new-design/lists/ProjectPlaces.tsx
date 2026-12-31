import type { EnvironmentProject } from "@yunoo/client-runtime/state/models";
import { T } from "gt-react";

import { ProjectFavicon } from "../../ProjectFavicon";
import { pullRequestProjectKey } from "../../pullRequest/PullRequestListFilters";
import { PageListHeading, PageListItem } from "../PageList";
import { countLabel, type ListCounts } from "./useHeldCounts";

/** The projects of a page's list, each one narrowing it to its own rows. */
export function ProjectPlaces({
  projects,
  counts,
  place,
  onPlace,
}: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly counts: ListCounts | null;
  /** The chosen project's key, or whatever else the list shows. */
  readonly place: string | null;
  readonly onPlace: (projectKey: string) => void;
}) {
  if (projects.length === 0) return null;
  const last = projects.filter((project) => project.isScratch);
  const listed = [...projects.filter((project) => !project.isScratch), ...last];
  return (
    <>
      <PageListHeading>
        <T>Projects</T>
      </PageListHeading>
      {listed.map((project) => {
        const key = pullRequestProjectKey(project);
        return (
          <PageListItem
            key={key}
            mark={<ProjectFavicon project={project} className="size-4.5 rounded-sm" />}
            count={countLabel(counts, key)}
            selected={place === key}
            onSelect={() => onPlace(key)}
          >
            {project.isScratch ? <T>No project</T> : project.title}
          </PageListItem>
        );
      })}
    </>
  );
}
