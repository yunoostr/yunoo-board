import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { SheetHeader } from "../../../components/ui/SheetHeader";
import { FitSheet } from "../../../components/ui/FitSheet";
import { SheetIntro } from "../../../components/ui/SheetIntro";
import { SheetActionButton } from "./gitSheetComponents";
import { useGitConfirm, type GitConfirmParams } from "./useGitConfirm";

export function GitConfirmSheet(props: StaticScreenProps<GitConfirmParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const {
    copy,
    canContinue,
    canMoveToFeatureBranch,
    continuePendingAction,
    movePendingActionToFeatureBranch,
  } = useGitConfirm(props.route.params);

  return (
    <FitSheet
      header={<SheetHeader title={gt`Confirm action`} onClose={() => navigation.goBack()} />}
      showsVerticalScrollIndicator={false}
    >
      <SheetIntro
        eyebrow={gt({ context: "eyebrow label above a confirmation title" })`Confirm`}
        title={copy?.title ?? gt`Run action on default branch?`}
        description={copy?.description ?? gt`Choose how to continue.`}
      />

      <View className="gap-3">
        <SheetActionButton
          icon="arrow.right.circle"
          label={copy?.continueLabel ?? gt`Continue`}
          disabled={!canContinue}
          onPress={() => void continuePendingAction()}
        />
        <SheetActionButton
          icon="arrow.branch"
          label={gt`Feature branch & continue`}
          disabled={!canMoveToFeatureBranch}
          tone="primary"
          onPress={() => void movePendingActionToFeatureBranch()}
        />
      </View>
    </FitSheet>
  );
}
