import { LegendList } from "@legendapp/list/react-native";
import { useNavigation } from "@react-navigation/native";
import type { PullRequestListLine } from "@yunoo/client-runtime/thread-pull-requests";
import { select, useGT } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { linkedPullRequestKey } from "../../features/threads/LinkedPullRequestList";
import type { LinkedPullRequestActions } from "../../features/threads/useLinkedPullRequestActions";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { ND } from "../metrics";
import { NdIconButton } from "../NdHeader";
import { NdLinkedPullRequestRow } from "./LinkedPullRequestRow";
import { NdRouteSheet, SheetNote } from "./NdRouteSheet";

/** The pull requests of a thread, the open ones first. */
export function NdThreadPullRequestsSheet(props: {
  readonly lines: ReadonlyArray<PullRequestListLine>;
  readonly openCount: number;
  readonly openPullRequest: (url: string) => Promise<boolean>;
  readonly actions: LinkedPullRequestActions;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { actions, lines, openCount, openPullRequest } = props;
  const term = changeRequestTermKind(actions.terminology);
  return (
    <NdRouteSheet
      title={gt`${select(
        { term },
        {
          mr: "Linked merge requests",
          cr: "Linked change requests",
          other: "Linked pull requests",
        },
      )}`}
      subtitle={
        lines.length > 0
          ? gt`${{ open: openCount }} open · ${{ linked: lines.length }} linked`
          : undefined
      }
      trailing={
        actions.canLink ? (
          <NdIconButton
            icon="plus"
            label={gt`${select(
              { term },
              {
                mr: "Link merge request",
                cr: "Link change request",
                other: "Link pull request",
              },
            )}`}
            onPress={actions.promptLink}
          />
        ) : null
      }
      onClose={() => navigation.goBack()}
    >
      <LegendList
        className="flex-1"
        renderScrollComponent={NativeScrollView}
        data={lines}
        extraData={props}
        keyExtractor={linkedPullRequestKey}
        renderItem={({ item }) => (
          <NdLinkedPullRequestRow line={item} openPullRequest={openPullRequest} actions={actions} />
        )}
        estimatedItemSize={ND.tallRow}
        recycleItems={false}
        alwaysBounceVertical
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        ListEmptyComponent={
          <SheetNote>
            {gt`${select(
              { term },
              {
                mr: "No linked merge requests.",
                cr: "No linked change requests.",
                other: "No linked pull requests.",
              },
            )}`}
          </SheetNote>
        }
      />
    </NdRouteSheet>
  );
}
