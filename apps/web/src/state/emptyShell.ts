import { useAtomValue } from "@effect/atom-react";
import { enabledEnvironmentIds } from "@yunoo/client-runtime/state/connections";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { environmentSummaries } from "./presentation";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import {
  allEnvironmentShellsBootstrappedAtom,
  environmentShell,
  expectsPrimaryEnvironment,
} from "./shell";

/** Why the thread list is empty while no project is known. */
interface EmptyShell {
  /** `none`: nobody is left to answer; `loading`: one still may soon; `silent`: some will not for now. */
  readonly status: "none" | "loading" | "silent";
  /** At least one environment did answer, without a project. */
  readonly answered: boolean;
  /** The ones that did not; a null label is the app's own server, before it has said its name. */
  readonly missing: ReadonlyArray<{ readonly key: string; readonly label: string | null }>;
}

export const emptyShellAtom = Atom.make((get): EmptyShell => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  if (!catalog.isReady) return { status: "loading", answered: false, missing: [] };
  const enabled = [...enabledEnvironmentIds(catalog)];
  const silent = enabled.filter((id) =>
    Option.isNone(get(environmentShell.stateValueAtom(id)).snapshot),
  );
  const answered = silent.length < enabled.length;
  const undiscovered = expectsPrimaryEnvironment() && get(primaryEnvironmentIdAtom) === null;
  const missing = [
    ...(undiscovered ? [{ key: "primary", label: null }] : []),
    ...get(environmentSummaries.environmentsAtom).flatMap((environment) =>
      silent.includes(environment.environmentId) &&
      // A machine that is often offline is not news once another has answered.
      !(answered && environment.isExpectedOffline === true)
        ? [{ key: environment.environmentId, label: environment.environmentLabel }]
        : [],
    ),
  ];
  if (missing.length === 0) return { status: "none", answered, missing };
  const settled = !undiscovered && get(allEnvironmentShellsBootstrappedAtom);
  return { status: settled ? "silent" : "loading", answered, missing };
}).pipe(
  Atom.withEquality<EmptyShell>((a, b) => JSON.stringify(a) === JSON.stringify(b)),
  Atom.withLabel("web-empty-shell"),
);

export function useEmptyShell(): EmptyShell {
  return useAtomValue(emptyShellAtom);
}
