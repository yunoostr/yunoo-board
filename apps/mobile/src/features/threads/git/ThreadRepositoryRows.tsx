import type {
  PinnedThreadRepository,
  ThreadRepositorySection,
} from "@yunoo/client-runtime/state/thread-repositories";
import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { memo } from "react";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import {
  useOtherRepositories,
  useRepositoryRow,
  useThreadRepositories,
  type ThreadRepositoriesProps,
} from "./useThreadRepositories";

const RepositoryRow = memo(function RepositoryRow(props: {
  readonly environmentId: EnvironmentId;
  readonly section: ThreadRepositorySection;
  readonly onOpen: (section: ThreadRepositorySection) => void;
}) {
  const row = useRepositoryRow(props.environmentId, props.section);
  return (
    <ListRow
      icon="folder"
      label={props.section.name}
      description={row.description}
      detail={row.detail}
      onPress={() => props.onOpen(props.section)}
    />
  );
});

/** Mounted while the picker is open, so the folder list is read only when someone asks for it. */
function OtherRepositoryRows(
  props: Parameters<typeof useOtherRepositories>[0] & {
    readonly onPick: (repository: PinnedThreadRepository) => void;
  },
) {
  const { repositories, note } = useOtherRepositories(props);
  if (note !== null) {
    return (
      <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
        {note}
      </Text>
    );
  }
  return repositories.map((repository) => (
    <ListRow
      key={repository.repositoryPath}
      icon="plus"
      label={repository.name}
      onPress={() => props.onPick(repository)}
    />
  ));
}

/** Folded rows are not rendered, so they hold no subscription. */
export function ThreadRepositoryRows(props: ThreadRepositoriesProps) {
  const gt = useGT();
  const list = useThreadRepositories(props);
  if (list === null) return null;
  const { sections, fold, picker } = list;

  return (
    <ListSection title={gt`Repositories`}>
      {list.emptyNote !== null ? (
        <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
          {list.emptyNote}
        </Text>
      ) : null}
      {sections.visible.map((section) => (
        <RepositoryRow
          key={section.key}
          environmentId={props.threadRef.environmentId}
          section={section}
          onOpen={props.onOpen}
        />
      ))}
      {fold !== null ? (
        <ListRow
          icon={fold.open ? "chevron.up" : "chevron.down"}
          label={fold.label}
          onPress={fold.toggle}
        />
      ) : null}
      {picker !== null ? (
        <ListRow
          icon="folder.badge.plus"
          label={picker.label}
          description={picker.description}
          disabled={picker.disabled}
          onPress={picker.toggle}
        />
      ) : null}
      {picker !== null && picker.open ? (
        <OtherRepositoryRows
          environmentId={props.threadRef.environmentId}
          projectId={props.projectId}
          threadCwd={props.threadCwd}
          taskFolder={props.taskFolder}
          sections={sections}
          onPick={picker.pick}
        />
      ) : null}
    </ListSection>
  );
}
