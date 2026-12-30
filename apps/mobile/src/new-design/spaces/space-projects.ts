import { useAtomValue } from "@effect/atom-react";
import { projectsInOpenSpace } from "@yunoo/client-runtime/state/open-space";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { Atom } from "effect/reactivity";

import { botEnvironmentsAtom } from "../../state/bot-directory";
import { environmentProjects } from "../../state/projects";
import { parentShell, spaceViewAtom } from "../../state/spaces";
import { environmentThreadShells } from "../../state/threads";
import { useNewFrame } from "../frame/new-frame-context";
import type { SpaceProjects } from "./space-content.logic";

const everyProjectAtom = Atom.make<SpaceProjects | null>(null);

const sameIds = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

// Read again at each word a bot writes: the pages must not ask their lists again for that.
const spaceProjectsAtom = Atom.make((get): SpaceProjects | null => {
  const view = get(spaceViewAtom);
  if (view.open === null) return null;
  const { environmentId } = view.open;
  const bots = get(botEnvironmentsAtom).flatMap((machine) =>
    (machine.bots ?? []).map((bot) => ({ environmentId: machine.environmentId, bot })),
  );
  const parentOf = (thread: EnvironmentThreadShell) => parentShell(thread, get);
  const threads = get(environmentThreadShells.visibleThreadShellsAtom);
  const isUsed = projectsInOpenSpace(view, bots, threads, parentOf);
  const ids = get(environmentProjects.projectsAtom)
    .filter((project) => project.environmentId === environmentId)
    .map((project) => project.id)
    .sort();
  const used = ids.filter((projectId) => isUsed({ environmentId, projectId }));
  return { environmentId, used, others: ids.filter((id) => !used.includes(id)) };
}).pipe(
  Atom.withEquality<SpaceProjects | null>(
    (a, b) =>
      a === b ||
      (a !== null &&
        b !== null &&
        a.environmentId === b.environmentId &&
        sameIds(a.used, b.used) &&
        sameIds(a.others, b.others)),
  ),
  Atom.withLabel("mobile-space-projects"),
);

/** The projects the open space uses, for the pages that list by project; null shows them all. */
export const useSpaceProjects = () =>
  useAtomValue(useNewFrame() ? spaceProjectsAtom : everyProjectAtom);
