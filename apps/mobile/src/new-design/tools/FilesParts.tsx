import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, type TextInputInstance, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SearchField } from "../../components/ui/SearchField";
import type { VisibleFileTreeNode } from "../../features/files/fileTree";
import { useEnvironmentQuery } from "../../state/query";
import { vcsEnvironment } from "../../state/vcs";
import { ChatSheetSegments } from "../chat/ChatSheet";
import { FrameSearchField } from "../frame/PageHeader";
import { ND } from "../metrics";
import { NdRowIcon } from "../NdRow";
import { NdIcon } from "../NdIcon";
import { NdText } from "../NdText";
import { changedPathsUnder } from "./changed-paths";
import { type MenuLeaf, MenuItemsSheet } from "./MenuItemsSheet";
import type { EnvironmentId } from "@yunoo/contracts";

/** The top of the list of files: the search is always there, under the title. */
export function FilesPageHeader(props: {
  readonly projectName: string;
  readonly searchQuery: string;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onRefresh: () => void;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const inputRef = useRef<TextInputInstance>(null);
  return (
    <>
      <AppBar
        title={gt({ context: "screen title, workspace files" })`Files`}
        subtitle={props.projectName}
        onBack={props.onBack}
        hideBottomBorder
        actions={[
          {
            accessibilityLabel: gt`Refresh files`,
            icon: "arrow.clockwise",
            onPress: props.onRefresh,
          },
        ]}
      />
      <View
        className="flex-row bg-nd-canvas"
        style={{ paddingHorizontal: ND.bubbleGutter, paddingBottom: 8 }}
      >
        <FrameSearchField>
          <SearchField
            inputRef={inputRef}
            autoFocus={false}
            accessibilityLabel={gt`Search files`}
            clearAccessibilityLabel={gt`Clear file search`}
            placeholder={gt({ context: "search field placeholder" })`Search`}
            value={props.searchQuery}
            onChangeText={props.onSearchQueryChange}
          />
        </FrameSearchField>
      </View>
    </>
  );
}

const DEPTH_STEP = 26;
/** Deeper folders stop moving right, or a name would have no room left. */
const DEEPEST_STEP = 5;

const FOLDER_OPEN = { ios: "folder", android: "folder_open" } as const;

/** A folder or a file, at its depth. */
export function FileRow(props: {
  readonly item: VisibleFileTreeNode;
  readonly expanded: boolean;
  readonly loading: boolean;
  /** Not committed yet. */
  readonly changed: boolean;
  readonly onPressIn: () => void;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { node, depth } = props.item;
  const directory = node.kind === "directory";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.changed ? gt`${{ path: node.path }}, modified` : node.path}
      accessibilityState={directory ? { expanded: props.expanded } : undefined}
      onPressIn={props.onPressIn}
      onPress={props.onPress}
      className="flex-row items-center active:opacity-55"
      style={{
        minHeight: ND.row,
        gap: ND.rowGap,
        paddingLeft: ND.gutter + Math.min(depth, DEEPEST_STEP) * DEPTH_STEP,
        paddingRight: ND.gutter,
      }}
    >
      <NdRowIcon>
        <NdIcon
          name={directory ? (props.expanded ? FOLDER_OPEN : "folder") : "doc.text"}
          tintColorClassName={node.ignored ? "accent-nd-faint" : "accent-nd-muted"}
        />
      </NdRowIcon>
      <NdText
        numberOfLines={1}
        ellipsizeMode="middle"
        className={node.ignored ? "min-w-0 flex-1 text-nd-faint" : "min-w-0 flex-1"}
      >
        {node.name}
      </NdText>
      {directory && props.expanded && props.loading ? (
        <AppActivityIndicator
          size="small"
          accessibilityLabel={gt`Loading ${{ name: node.name }}`}
        />
      ) : props.changed ? (
        <NdText size="secondary" className="shrink-0 text-nd-faint">
          {gt({ context: "a file with changes not committed yet" })`modified`}
        </NdText>
      ) : null}
    </Pressable>
  );
}

/** The files of `cwd` with changes not committed yet. Asks nothing while `cwd` is null. */
export function useChangedPaths(
  environmentId: EnvironmentId | null,
  cwd: string | null,
): ReadonlySet<string> {
  const git = useEnvironmentQuery(
    environmentId === null || cwd === null
      ? null
      : vcsEnvironment.status({ environmentId, input: { cwd } }),
  ).data;
  return changedPathsUnder(cwd, git?.workingTree ?? null);
}

type FileAction = {
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  readonly inline: boolean;
  readonly onPress: () => unknown;
};

/** The actions that leave the page or load it again, after those on its text. */
const LAST_ACTIONS: ReadonlySet<string> = new Set(["open-pdf", "open-browser", "refresh"]);

/** The top of a file: how to read it under its name, everything else in « … ». */
export function FilePageHeader(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly activeMode: string;
  readonly onBack: () => void;
  readonly actions: ReadonlyArray<FileAction>;
}) {
  const gt = useGT();
  const [menuOpen, setMenuOpen] = useState(false);
  const modes = props.actions.filter(({ inline }) => inline);
  const items = props.actions.flatMap((action): MenuLeaf[] =>
    action.inline
      ? []
      : [
          {
            id: action.id,
            title: action.title,
            icon: action.icon,
            onPress: () => void action.onPress(),
          },
        ],
  );
  return (
    <>
      <AppBar
        title={props.title}
        subtitle={props.subtitle}
        onBack={props.onBack}
        hideBottomBorder
        actions={
          items.length === 0
            ? []
            : [
                {
                  accessibilityLabel: gt`File actions`,
                  icon: "ellipsis",
                  onPress: () => setMenuOpen(true),
                },
              ]
        }
      />
      {modes.length < 2 ? null : (
        <View className="bg-nd-canvas pb-1">
          <ChatSheetSegments
            label={gt({ context: "how a file is shown" })`View`}
            choices={modes.map((mode) => ({
              value: mode.id,
              label: mode.id === "source" ? gt({ context: "file view mode" })`Text` : mode.title,
            }))}
            value={props.activeMode}
            onChange={(id) => void modes.find((mode) => mode.id === id)?.onPress()}
          />
        </View>
      )}
      {menuOpen ? (
        <MenuItemsSheet
          title={props.title}
          groups={[
            items.filter(({ id }) => !LAST_ACTIONS.has(id)),
            items.filter(({ id }) => LAST_ACTIONS.has(id)),
          ]}
          onClosed={() => setMenuOpen(false)}
        />
      ) : null}
    </>
  );
}
