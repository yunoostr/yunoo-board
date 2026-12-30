import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import { SheetHeader } from "../../../components/ui/SheetHeader";
import { FitSheet } from "../../../components/ui/FitSheet";
import { FormField, FormSection } from "../../../components/ui/FormSection";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListSection } from "../../../components/ui/ListSection";
import { SheetActionButton } from "./gitSheetComponents";
import { useGitBranches } from "./useGitBranches";

type GitBranchesSheetProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
}>;

export function GitBranchesSheet(_props: GitBranchesSheetProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const git = useGitBranches();

  return (
    <FitSheet
      header={<SheetHeader title={gt`Branches & worktrees`} onClose={() => navigation.goBack()} />}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <FormSection title={gt`New branch`}>
        <FormField
          value={git.newBranchName}
          onChangeText={git.setNewBranchName}
          placeholder="feature/mobile-polish"
          accessibilityLabel={gt`New branch name`}
        />
        <SheetActionButton
          icon="plus"
          label={gt`Create & checkout`}
          tone="primary"
          disabled={!git.canCreateBranch}
          onPress={git.createBranch}
        />
      </FormSection>

      <FormSection title={gt`New worktree`}>
        <FormField
          label={gt`Base branch`}
          value={git.worktreeBaseBranch}
          onChangeText={git.setWorktreeBaseBranch}
          placeholder="main"
          accessibilityLabel={gt`Worktree base branch`}
        />
        <FormField
          label={gt`New branch`}
          value={git.worktreeBranchName}
          onChangeText={git.setWorktreeBranchName}
          placeholder="feature/mobile-thread"
          accessibilityLabel={gt`Worktree branch name`}
        />
        <SheetActionButton
          icon="square.split.2x1"
          label={gt`Create worktree`}
          tone="primary"
          disabled={!git.canCreateWorktree}
          onPress={git.createWorktree}
        />
      </FormSection>

      <ListSection title={gt`Existing branches`} footer={git.emptyNote}>
        {git.branches.map((branch, index) => (
          <ListChoiceRow
            key={branch.name}
            label={branch.name}
            description={branch.description}
            selected={branch.current}
            separated={index > 0}
            disabled={branch.disabled}
            onPress={branch.checkout}
          />
        ))}
      </ListSection>
      {git.hasMore ? (
        <SheetActionButton
          icon="arrow.down.circle"
          label={gt`Load more`}
          disabled={git.isLoadingMore}
          onPress={git.loadMore}
        />
      ) : null}
    </FitSheet>
  );
}
