import { LegendList } from "@legendapp/list/react-native";
import { part, plural, useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { Menu } from "../../components/ui/Menu";
import type { ChangedFiles } from "../../features/pull-requests/useChangedFiles";
import { fileDirectory } from "../../features/pull-requests/pullRequestFileSections";
import { useChangedFileLabel } from "../../features/pull-requests/useChangedFileLabel";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { HideSystemBar } from "../HideSystemBar";
import { ND } from "../metrics";
import { NdIconButton, TITLE_MAX_SCALE } from "../NdHeader";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { changedFileName, LineCounts } from "./CodeFile";

/** The changed files of a pull request, in the order they are read. A tick marks the read ones. */
export function NdFilesSheet(props: {
  readonly files: ChangedFiles;
  readonly onOpen: (path: string) => void;
  readonly onClose: () => void;
  /** What could not be read, or why the list is empty. */
  readonly notices: ReactNode;
  readonly footer: ReactNode;
}) {
  const gt = useGT();
  const label = useChangedFileLabel();
  const { filter, viewed, pr, parsed, loading } = props.files;
  const shown = parsed.kind === "files" ? parsed.files : [];
  const count = pr?.changedFiles ?? shown.length;
  const names = new Map<string, number>();
  for (const { path } of shown) {
    const name = changedFileName(path);
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  return (
    <View collapsable={false} className="flex-1 bg-nd-sheet">
      <HideSystemBar />
      <View
        className="flex-row items-center"
        style={{ minHeight: 60, paddingTop: 12, paddingLeft: ND.gutter, paddingRight: 10 }}
      >
        <NdText
          size="title"
          accessibilityRole="header"
          maxFontSizeMultiplier={TITLE_MAX_SCALE}
          className="min-w-0 flex-1"
        >
          {loading && pr === null
            ? gt`Changed files`
            : gt`${plural(
                { count },
                {
                  one: part`${{ count }} file`,
                  other: part`${{ count }} files`,
                },
              )}`}
        </NdText>
        <Menu
          title={gt`Filter review files`}
          actions={[
            {
              id: "hide-tests",
              title: gt`Hide test files`,
              state: filter.hideTestFiles ? "on" : "off",
            },
            ...(filter.canHideViewedFiles
              ? [
                  {
                    id: "hide-viewed",
                    title: gt`Hide viewed files`,
                    state: filter.hideViewedFiles ? ("on" as const) : ("off" as const),
                  },
                ]
              : []),
          ]}
          onPressAction={({ nativeEvent }) =>
            nativeEvent.event === "hide-viewed" ? filter.toggleViewedFiles() : filter.toggle()
          }
        >
          <View pointerEvents="none">
            <NdIconButton
              icon={
                filter.hideTestFiles || filter.hideViewedFiles
                  ? "line.3.horizontal.decrease.circle.fill"
                  : "line.3.horizontal.decrease.circle"
              }
              label={gt`Filter review files`}
              onPress={() => undefined}
            />
          </View>
        </Menu>
        <NdIconButton icon="xmark" label={gt`Close`} onPress={props.onClose} />
      </View>
      <LegendList
        className="flex-1"
        data={shown}
        extraData={viewed}
        keyExtractor={(file) => file.id}
        recycleItems={false}
        estimatedItemSize={ND.row}
        renderScrollComponent={NativeScrollView}
        contentContainerStyle={{ paddingBottom: 20 }}
        renderItem={({ item: file }) => {
          const name = changedFileName(file.path);
          const read = viewed.isViewed(file.path);
          const notes = [
            // Two files of the same name are told apart by where they are.
            (names.get(name) ?? 0) > 1 ? fileDirectory(file.path) : null,
            file.previousPath ? gt`Renamed from ${{ path: file.previousPath }}` : null,
          ].filter(Boolean);
          return (
            <NdRow
              icon={read ? "checkmark" : "doc.text"}
              title={name}
              subtitle={notes.length > 0 ? notes.join(" · ") : undefined}
              accessibilityLabel={label(file, read)}
              trailing={<LineCounts additions={file.additions} deletions={file.deletions} />}
              onPress={() => props.onOpen(file.path)}
            />
          );
        }}
        ListHeaderComponent={<View style={{ paddingHorizontal: ND.gutter }}>{props.notices}</View>}
        ListEmptyComponent={
          loading ? (
            <AppActivityIndicator className="my-10" colorClassName="accent-nd-muted" />
          ) : null
        }
        ListFooterComponent={<View style={{ paddingHorizontal: ND.gutter }}>{props.footer}</View>}
      />
    </View>
  );
}
