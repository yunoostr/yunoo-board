import { hasOnlyDemo, isLeftOutOfList } from "./demo.logic";
import { useWorkspaceEnvironments } from "./workspace";

/** Tells which pages to leave out of a list that is about every environment. */
export function useHiddenInDemo(): (page: string) => boolean {
  const onlyDemo = hasOnlyDemo(useWorkspaceEnvironments());
  return (page) => isLeftOutOfList(onlyDemo, page);
}
