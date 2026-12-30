import { FitSheet } from "../../../components/ui/FitSheet";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { Button } from "../../../components/ui/Button";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { T, useGT, Var } from "gt-react-native";
import { ActivityIndicator, Pressable, View } from "react-native";
import { formatDiffCount } from "@yunoo/client-runtime/diff-count";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { useGitCommitForm, type GitCommitParams } from "./useGitCommitForm";

export function GitCommitSheet(props: StaticScreenProps<GitCommitParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const form = useGitCommitForm(props.route.params);
  const { allFiles, allSelected, filesError, hasCurrentFiles } = form;

  return (
    <FitSheet
      header={
        <SheetHeader
          title={gt`Commit changes`}
          subtitle={form.subtitle}
          onCancel={() => navigation.goBack()}
          accessibilityLabel={gt`Cancel commit`}
        />
      }
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      contentContainerClassName="px-5 pt-4 gap-5"
    >
      {form.isDefaultRef ? (
        <Text className="text-sm text-warning-foreground">
          <T>You’re on the default branch. You can create a new branch when committing.</T>
        </Text>
      ) : null}
      <View className="gap-2">
        <Text className="text-sm font-yunoo-medium text-foreground">
          <T>Commit message</T>
        </Text>
        <TextInput
          multiline
          accessibilityLabel={gt`Commit message`}
          value={form.commitMessage}
          onChangeText={form.setCommitMessage}
          placeholder={gt`Describe your changes…`}
          textAlignVertical="top"
          className="min-h-24 rounded-xl bg-subtle px-4 py-3 text-base"
        />
        <Text className="text-xs text-foreground-muted">
          <T>Leave empty to generate a message automatically.</T>
        </Text>
      </View>
      <View>
        <View className="flex-row items-center justify-between gap-2 pb-2">
          <View className="flex-1 gap-1">
            <Text className="text-base font-yunoo-bold text-foreground">
              <T>Changed files</T>
            </Text>
            {hasCurrentFiles ? (
              <Text className="text-xs text-foreground-muted">
                <T>
                  <Var>{form.selectedCount}</Var> of <Var>{allFiles.length}</Var> selected · +
                  <Var>{formatDiffCount(form.selectedInsertions)}</Var> −
                  <Var>{formatDiffCount(form.selectedDeletions)}</Var>
                </T>
              </Text>
            ) : null}
          </View>
          {allFiles.length > 0 ? (
            <Button
              label={
                allSelected
                  ? gt`Deselect all`
                  : gt({ context: "selects every changed file to commit" })`Select all`
              }
              tone="text"
              onPress={form.toggleAll}
            />
          ) : null}
        </View>
        {form.isFilesLoading ? (
          <View className="items-center py-4">
            <ActivityIndicator />
          </View>
        ) : filesError !== null ? (
          <View className="gap-3 py-3">
            <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
              {filesError}
            </Text>
            <Button
              label={gt`Try again`}
              tone="secondary"
              size="compact"
              onPress={form.retryFiles}
            />
          </View>
        ) : !hasCurrentFiles || allFiles.length === 0 ? (
          <Text className="py-4 text-sm text-foreground-muted">
            <T>No changed files to commit.</T>
          </Text>
        ) : (
          allFiles.map((file) => {
            const included = form.isIncluded(file.path);
            const slash = file.path.lastIndexOf("/");
            const name = file.path.slice(slash + 1);
            const directory = slash >= 0 ? file.path.slice(0, slash) : null;
            return (
              <Pressable
                key={file.path}
                className="min-h-16 flex-row items-center gap-3 border-t border-border-subtle py-3"
                accessibilityRole="checkbox"
                accessibilityLabel={file.path}
                accessibilityState={{ checked: included }}
                onPress={() => form.toggleFile(file.path)}
              >
                <View
                  className={cn(
                    "size-5 items-center justify-center rounded-full",
                    included ? "bg-primary" : "border border-input-border",
                  )}
                >
                  {included ? (
                    <SymbolView
                      name="checkmark"
                      size={13}
                      tintColorClassName="accent-primary-foreground"
                    />
                  ) : null}
                </View>
                <View className="flex-1 gap-1">
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="middle"
                    className="text-sm font-yunoo-medium text-foreground"
                  >
                    {name}
                  </Text>
                  {directory ? (
                    <Text
                      numberOfLines={1}
                      ellipsizeMode="middle"
                      className="text-xs text-foreground-muted"
                    >
                      {directory}
                    </Text>
                  ) : null}
                </View>
                <View className="flex-row gap-2">
                  <Text className="text-xs text-adaptive-emerald-700-300">
                    +{formatDiffCount(file.insertions)}
                  </Text>
                  <Text className="text-xs text-adaptive-rose-700-300">
                    −{formatDiffCount(file.deletions)}
                  </Text>
                </View>
              </Pressable>
            );
          })
        )}
      </View>
      <View className="gap-2">
        <Button
          label={gt`Commit changes`}
          icon="checkmark"
          tone="primary"
          fullWidth
          disabled={!form.canCommit}
          onPress={() => void form.runCommitAction(false)}
        />
        <Button
          label={gt`Commit on a new branch`}
          icon="arrow.branch"
          tone="text"
          fullWidth
          disabled={!form.canCommitOnNewBranch}
          onPress={() => void form.runCommitAction(true)}
        />
      </View>
    </FitSheet>
  );
}
