import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId, ThreadId, UserInputQuestion } from "@yunoo/contracts";
import {
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@yunoo/shared/textDirection";
import { Platform, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { isHiddenInDemo } from "../../state/demo.logic";
import { useLiveThreadLinkLabels } from "../../state/entities";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";

export function proseDirectionStyle(text: string, setDirection: TextDirection | undefined) {
  const direction = textDirection(text);
  return {
    ...(direction ? { direction, writingDirection: direction } : null),
    textAlign: (direction === "rtl") === (setDirection === "rtl") ? "left" : "right",
  } as const;
}

export function QuestionText(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly setDirection: TextDirection | undefined;
  readonly preserveSoftBreaks?: boolean;
  /** "context": small and muted, before a question. "title": large and bold, what it asks. */
  readonly variant?: "context" | "title";
  /** In place of the size of its variant. */
  readonly size?: { readonly fontSize: number; readonly lineHeight: number };
}) {
  const styles = useMarkdownPreviewStyles();
  const markdown = useLiveThreadLinkLabels(props.markdown, props.environmentId);
  const navigation = useNavigation();
  const openPullRequest = useOpenPullRequest();
  const opensFiles = !isHiddenInDemo(props.environmentId, "ThreadFile");
  const openLink = (href: string) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") {
      void openPullRequest(href);
      return;
    }
    const path = resolveFileLinkPath(props.workspaceRoot, link.path);
    if (path === null || !opensFiles) return;
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(
        resolveWorkspaceRelativeFilePath(props.workspaceRoot, path) ?? path,
      ),
      ...(link.line ? { line: String(link.line) } : {}),
    });
  };
  const textStyle =
    props.variant === "context"
      ? styles.contextTextStyle
      : props.variant === "title"
        ? styles.titleTextStyle
        : styles.nativeTextStyle;
  return (
    <SelectableMarkdownText
      markdown={markdown}
      textStyle={props.size === undefined ? textStyle : { ...textStyle, ...props.size }}
      writingDirection={markdownProseDirection(markdown)}
      // Android's renderer aligns relative to each paragraph's direction.
      textAlign={
        Platform.OS === "android" ? undefined : props.setDirection === "rtl" ? "right" : "left"
      }
      onLinkPress={openLink}
      linksFiles={opensFiles}
      preserveSoftBreaks={props.preserveSoftBreaks}
    />
  );
}

/** One answer a question offers, on a line of its own with all it says. */
export function QuestionOption(props: {
  readonly question: Pick<UserInputQuestion, "multiSelect">;
  readonly option: UserInputQuestion["options"][number] & { readonly preview?: string };
  readonly selected: boolean;
  /** "button" when the press is the whole answer. */
  readonly role: "button" | "checkbox" | "radio";
  readonly disabled: boolean;
  /** The answer is on its way. */
  readonly busy: boolean;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly setDirection: TextDirection | undefined;
  readonly onPress: () => void;
}) {
  const { option, question, selected, setDirection } = props;
  const description = option.description !== option.label ? option.description : undefined;
  return (
    <View className="gap-1.5">
      <Pressable
        accessibilityRole={props.role}
        accessibilityState={
          props.role === "button"
            ? { selected, disabled: props.disabled }
            : { checked: selected, disabled: props.disabled }
        }
        disabled={props.disabled}
        className={cn(
          "min-h-12 w-full flex-row items-center gap-3 rounded-2xl border px-3.5 py-2.5 active:opacity-70",
          selected ? "border-primary bg-primary/10" : "border-border bg-input",
          props.busy && "opacity-50",
        )}
        onPress={props.onPress}
      >
        {question.multiSelect ? (
          <View
            className={cn(
              "h-5 w-5 items-center justify-center rounded-md border",
              selected ? "border-primary bg-primary" : "border-foreground-tertiary",
            )}
          >
            {selected ? (
              <SymbolView
                name="checkmark"
                size={12}
                tintColorClassName="accent-primary-foreground"
              />
            ) : null}
          </View>
        ) : null}
        <View className="min-w-0 flex-1 gap-0.5">
          <Text
            className="font-yunoo-medium text-base text-foreground"
            style={proseDirectionStyle(option.label, setDirection)}
          >
            {option.label}
          </Text>
          {description ? (
            <Text
              className="font-sans text-sm leading-5 text-foreground-muted"
              style={proseDirectionStyle(description, setDirection)}
            >
              {description}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {option.preview ? (
        <View className="px-3.5">
          <QuestionText
            markdown={option.preview}
            environmentId={props.environmentId}
            threadId={props.threadId}
            workspaceRoot={props.workspaceRoot}
            setDirection={setDirection}
            preserveSoftBreaks
          />
        </View>
      ) : null}
    </View>
  );
}
