import type {
  PinnedThreadRepository,
  ThreadRepositorySection,
} from "@yunoo/client-runtime/state/thread-repositories";
import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { memo } from "react";

import {
  useOtherRepositories,
  useRepositoryRow,
  useThreadRepositories,
  type ThreadRepositoriesProps,
} from "../../features/threads/git/useThreadRepositories";
import { NdRow, NdSectionTitle } from "../NdRow";
import { SheetNote } from "./NdRouteSheet";

const RepositoryRow = memo(function RepositoryRow(props: {
  readonly environmentId: EnvironmentId;
  readonly section: ThreadRepositorySection;
  readonly onOpen: (section: ThreadRepositorySection) => void;
}) {
  const { section } = props;
  const row = useRepositoryRow(props.environmentId, section);
  return (
    <NdRow
      icon="folder"
      title={section.name}
      subtitle={row.description}
      trailing={row.detail}
      chevron
      onPress={() => props.onOpen(section)}
    />
  );
});

/** Mounted while the picker is open, so the folder list is read only when someone asks for it. */
function OtherRepositories(
  props: Parameters<typeof useOtherRepositories>[0] & {
    readonly onPick: (repository: PinnedThreadRepository) => void;
  },
) {
  const { repositories, note } = useOtherRepositories(props);
  if (note !== null) return <SheetNote>{note}</SheetNote>;
  return repositories.map((repository) => (
    <NdRow
      key={repository.repositoryPath}
      icon="plus"
      title={repository.name}
      onPress={() => props.onPick(repository)}
    />
  ));
}

/** The repositories a thread changed or was given. Folded rows are not drawn, so they ask nothing. */
export function RepositoryRows(props: ThreadRepositoriesProps) {
  const gt = useGT();
  const list = useThreadRepositories(props);
  if (list === null) return null;
  const { sections, fold, picker } = list;
  const { environmentId } = props.threadRef;
  return (
    <>
      <NdSectionTitle>{gt`Repositories`}</NdSectionTitle>
      {list.emptyNote === null ? null : <SheetNote>{list.emptyNote}</SheetNote>}
      {sections.visible.map((section) => (
        <RepositoryRow
          key={section.key}
          environmentId={environmentId}
          section={section}
          onOpen={props.onOpen}
        />
      ))}
      {fold === null ? null : (
        <NdRow
          icon={fold.open ? "chevron.up" : "chevron.down"}
          title={fold.label}
          onPress={fold.toggle}
        />
      )}
      {picker === null ? null : (
        <NdRow
          icon="folder.badge.plus"
          title={picker.label}
          subtitle={picker.description}
          disabled={picker.disabled}
          onPress={picker.toggle}
        />
      )}
      {picker?.open ? (
        <OtherRepositories
          environmentId={environmentId}
          projectId={props.projectId}
          threadCwd={props.threadCwd}
          taskFolder={props.taskFolder}
          sections={sections}
          onPick={picker.pick}
        />
      ) : null}
    </>
  );
}
