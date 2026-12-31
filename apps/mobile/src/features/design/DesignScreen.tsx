import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import type { DesignElements } from "@yunoo/client-runtime/state/design";
import { designAvailability } from "@yunoo/client-runtime/state/design-availability";
import { isEnvironmentAway } from "@yunoo/client-runtime/state/inbox";
import { scopeProjectRef, scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  DESIGN_FORMAT,
  type DesignTarget,
  type EnvironmentId,
  type ThreadId,
} from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { Button } from "../../components/ui/Button";
import { ND } from "../../new-design/metrics";
import { NdIcon } from "../../new-design/NdIcon";
import { NdText } from "../../new-design/NdText";
import { designEnvironment } from "../../state/design";
import { useEnvironmentServerConfig, useProject, useThreadShell } from "../../state/entities";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { useMessageTimeFormatter } from "../threads/useMessageTimeFormatter";
import { readDesignFile } from "./design-files";
import { designName, placeOfElement } from "./design-names";
import { DesignCommentBar, DesignCommentForm } from "./DesignCommentForm";
import { DesignCommentsSheet } from "./DesignCommentsSheet";
import { DesignHistorySheet } from "./DesignHistorySheet";
import { DesignPagesSheet } from "./DesignPagesSheet";
import { DesignTry } from "./DesignTry";
import {
  type DesignMarks,
  type DesignPlace,
  type DesignShown,
  DesignWebView,
} from "./DesignWebView";
import { useDesignCommenting } from "./useDesignCommenting";
import { useDesignVersions } from "./useDesignVersions";

type DesignScreenProps = StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly target: DesignTarget;
  /** Where it was opened from. The bot of that thread gets the comments. */
  readonly threadId?: ThreadId;
}>;

/** The design of a project, or of a thread without one: to look at, and to try. */
export function DesignScreen({ route }: DesignScreenProps) {
  const gt = useGT();
  const { environmentId, target, threadId } = route.params;
  const project = useProject(
    target.type === "project" ? scopeProjectRef(environmentId, target.projectId) : null,
  );
  const thread = useThreadShell(
    target.type === "thread" ? scopeThreadRef(environmentId, target.threadId) : null,
  );
  const title = project?.title ?? thread?.title ?? gt`Design`;
  const state = designAvailability(useEnvironmentServerConfig(environmentId));
  if (state === "off") {
    return (
      <DesignNotice
        title={title}
        heading={gt`Design is turned off`}
        detail={gt`Turn it on from a computer, in Settings, Labs. What was drawn is still there.`}
      />
    );
  }
  if (state === "unsupported") {
    return (
      <DesignNotice
        title={title}
        heading={gt`Design needs a newer server`}
        detail={gt`Update Yunoo on this machine to open its designs.`}
      />
    );
  }
  return (
    <OpenDesign
      title={title}
      environmentId={environmentId}
      target={target}
      threadId={threadId}
      isSupported={state === "on"}
    />
  );
}

function OpenDesign({
  title,
  environmentId,
  target,
  threadId,
  isSupported,
}: {
  readonly title: string;
  readonly environmentId: EnvironmentId;
  readonly target: DesignTarget;
  readonly threadId: ThreadId | undefined;
  /** False until the server has said what it can do. */
  readonly isSupported: boolean;
}) {
  const gt = useGT();
  const { presentation } = useEnvironmentPresentation(environmentId);
  const isAway = presentation !== null && isEnvironmentAway(presentation.connection.phase);
  const live = useEnvironmentQuery(
    isSupported ? designEnvironment.file({ environmentId, input: { target } }) : null,
  );
  const kept = useEnvironmentQuery(designEnvironment.kept({ environmentId, target })).data;
  const capabilities = useEnvironmentServerConfig(environmentId)?.environment.capabilities;
  const askedIn = target.type === "thread" ? target.threadId : threadId;
  const workedPage =
    askedIn !== undefined && isSupported && capabilities?.designWorkedPage === true
      ? designEnvironment.workedPage({ environmentId, input: { target, threadId: askedIn } })
      : null;
  const worked = useEnvironmentQuery(workedPage);
  const [isOpened, setIsOpened] = useState(false);
  // One that the server refuses to show is not shown from here either.
  const file = live.data ?? (live.error === null || isAway ? kept : null);
  if (file !== null && file.format > DESIGN_FORMAT) {
    return (
      <DesignNotice
        title={title}
        heading={gt`This design needs a newer app`}
        detail={gt`A newer version of Yunoo made it. Update this app to open it here.`}
      />
    );
  }
  // The page it opens on is known first, or another one would show for a moment.
  const isOpening = !isAway && workedPage !== null && worked.data === null && worked.error === null;
  if (file !== null && !isOpening && !isOpened) setIsOpened(true);
  if (file !== null && (isOpened || !isOpening)) {
    return (
      <DesignViewer
        title={title}
        environmentId={environmentId}
        target={target}
        threadId={threadId}
        elements={file.elements}
        workedPageId={worked.data?.pageId ?? null}
        isAway={isAway}
      />
    );
  }
  if (isAway) {
    return (
      <DesignNotice
        title={title}
        heading={gt`This machine does not answer`}
        detail={gt`This design was not opened on this phone yet. It shows as soon as the machine is back.`}
      />
    );
  }
  if (live.error !== null) {
    return (
      <DesignNotice
        title={title}
        heading={gt`The design could not be opened`}
        detail={live.error}
        onRetry={live.refresh}
      />
    );
  }
  return (
    <DesignFrame title={title}>
      <DesignLoading />
    </DesignFrame>
  );
}

function DesignViewer({
  title,
  environmentId,
  target,
  threadId,
  elements,
  workedPageId,
  isAway,
}: {
  readonly title: string;
  readonly environmentId: EnvironmentId;
  readonly target: DesignTarget;
  readonly threadId: ThreadId | undefined;
  readonly elements: DesignElements;
  /** The page the bot of this thread worked on last. */
  readonly workedPageId: string | null;
  readonly isAway: boolean;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const formatTime = useMessageTimeFormatter();
  /** The bot's page it was last brought to. */
  const [followed, setFollowed] = useState(workedPageId);
  const [place, setPlace] = useState<DesignPlace>({ pageId: workedPageId, screenId: null });
  const [shown, setShown] = useState<DesignShown | null>(null);
  const [sheet, setSheet] = useState<"pages" | "history" | "comments" | null>(null);
  const [isTrying, setIsTrying] = useState(false);
  const [missingFiles, setMissingFiles] = useState(0);
  const [failures, setFailures] = useState({ count: 0, isNow: false });
  const history = useDesignVersions({ environmentId, target, isOpen: sheet === "history" });
  const commenting = useDesignCommenting({ environmentId, target, threadId, elements, isAway });
  const { writing } = commenting;
  const drawing = history.past ?? commenting.past ?? elements;
  // Only the design as it is now takes comments.
  const isNow = history.looking === null && !commenting.wantsBefore;
  const position = shown?.screens.findIndex(({ id }) => id === shown.screenId) ?? -1;
  const screen = shown?.screens[position];
  const page = drawing.get(shown?.pageId ?? "");
  const label =
    screen === undefined
      ? ((page && designName(page)) ?? gt`Untitled`)
      : gt`${{ name: screen.name ?? gt`Untitled` }}, ${{ position: position + 1 }} of ${{ count: shown?.screens.length ?? 0 }}`;
  const isEmpty =
    shown !== null && ![...drawing.values()].some(({ parentId }) => parentId === page?.id);
  // Only an empty page that nobody chose gives way to the one the bot works on.
  if (
    isNow &&
    isEmpty &&
    place.pageId === followed &&
    workedPageId !== null &&
    workedPageId !== followed &&
    elements.has(workedPageId)
  ) {
    setFollowed(workedPageId);
    setPlace({ pageId: workedPageId, screenId: null });
  }
  const hasBar = isNow && !failures.isNow && shown !== null && !isEmpty && commenting.isShown;
  const readFile = (asset: string) => readDesignFile(environmentId, target, asset);
  const at = history.looking === null ? null : formatTime(history.looking.endedAt);

  return (
    <DesignFrame
      title={title}
      onHistory={history.isKept ? () => setSheet("history") : undefined}
      onTry={shown === null || isEmpty ? undefined : () => setIsTrying(true)}
    >
      {isAway ? (
        <DesignLine>
          {gt`This machine does not answer. This is the design as it was last seen on this phone.`}
        </DesignLine>
      ) : null}
      {at === null ? null : (
        <DesignLine action={gt`Back to now`} onAction={() => history.lookAt(null)}>
          {history.failure === "gone"
            ? gt`This version is no longer kept.`
            : history.failure === "failed"
              ? gt`This version could not be opened.`
              : history.past === null
                ? gt`Opening the version from ${{ time: at }}`
                : gt`Version from ${{ time: at }}`}
        </DesignLine>
      )}
      {commenting.wantsBefore ? (
        <DesignLine action={gt`See after`} onAction={() => commenting.showBefore(false)}>
          {commenting.isPastLost
            ? gt`The drawing before could not be opened.`
            : gt`Before the changes`}
        </DesignLine>
      ) : null}
      {commenting.note === null ? null : <DesignLine>{commenting.note}</DesignLine>}
      {missingFiles === 0 ? null : (
        <DesignLine>{gt`Some images or fonts could not be loaded.`}</DesignLine>
      )}
      {page === undefined || writing !== null ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityHint={gt`Shows the pages and the screens`}
          onPress={() => setSheet("pages")}
          className="flex-row items-center justify-center active:opacity-55"
          style={{ minHeight: ND.touch, gap: 4, paddingHorizontal: ND.gutter }}
        >
          <NdText size="secondary" className="shrink text-nd-muted" numberOfLines={1}>
            {label}
          </NdText>
          <NdIcon name="chevron.down" size={14} tintColorClassName="accent-nd-faint" />
        </Pressable>
      )}
      <View className="flex-1" style={{ paddingBottom: hasBar ? 0 : insets.bottom }}>
        {failures.isNow ? (
          <DesignMessage
            heading={gt`The design could not be drawn`}
            detail={gt`It may be too large for this phone.`}
            onRetry={() => setFailures({ count: failures.count + 1, isNow: false })}
          />
        ) : (
          <DesignWebView
            key={failures.count}
            elements={drawing}
            place={place}
            marks={hasBar ? commenting.marks : NO_MARKS}
            readFile={readFile}
            canRead={!isAway}
            onPressed={hasBar ? commenting.press : undefined}
            onShown={setShown}
            onMissingFiles={setMissingFiles}
            onFailed={() => setFailures({ count: failures.count, isNow: true })}
          />
        )}
        {failures.isNow || (shown !== null && !isEmpty) ? null : (
          <View className="absolute inset-0 bg-nd-canvas">
            {isEmpty ? (
              <DesignMessage
                heading={gt`Nothing is drawn here yet`}
                detail={gt`Ask a bot for a drawing in a conversation. It shows here while it draws.`}
              />
            ) : (
              <DesignLoading />
            )}
          </View>
        )}
      </View>
      {!hasBar ? null : writing === null ? (
        <DesignCommentBar commenting={commenting} onList={() => setSheet("comments")} />
      ) : (
        <DesignCommentForm
          key={writing.id}
          environmentId={environmentId}
          commenting={commenting}
          writing={writing}
          element={elements.get(writing.elementId)}
        />
      )}
      <DesignCommentsSheet
        open={sheet === "comments"}
        environmentId={environmentId}
        elements={elements}
        commenting={commenting}
        onGo={(elementId) => setPlace(placeOfElement(elements, elementId))}
        onClose={() => setSheet(null)}
      />
      <DesignPagesSheet
        open={sheet === "pages"}
        elements={drawing}
        shown={shown}
        onShow={setPlace}
        onClose={() => setSheet(null)}
      />
      <DesignHistorySheet
        open={sheet === "history"}
        environmentId={environmentId}
        history={history}
        isAway={isAway}
        onClose={() => setSheet(null)}
      />
      {isTrying && shown !== null ? (
        <DesignTry
          elements={drawing}
          from={{ pageId: shown.pageId, screenId: shown.screenId }}
          readFile={readFile}
          onClose={(end) => {
            setIsTrying(false);
            setPlace(end);
          }}
        />
      ) : null}
    </DesignFrame>
  );
}

const NO_MARKS: DesignMarks = { selectedId: null, isWriting: false, pins: [] };

/** The page around the drawing, or around what is said in its place. */
function DesignFrame(props: {
  readonly title: string;
  readonly onHistory?: () => void;
  readonly onTry?: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { onHistory, onTry } = props;
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={props.title}
        onBack={() => navigation.goBack()}
        actions={[
          ...(onHistory === undefined
            ? []
            : [
                {
                  accessibilityLabel: gt({ context: "versions of a design" })`History`,
                  icon: "clock.arrow.circlepath",
                  onPress: onHistory,
                } satisfies AppBarAction,
              ]),
          ...(onTry === undefined
            ? []
            : [
                {
                  accessibilityLabel: gt({
                    context: "shows a design full screen, as an app",
                  })`Try`,
                  icon: "play",
                  onPress: onTry,
                } satisfies AppBarAction,
              ]),
        ]}
      />
      <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
        {props.children}
      </KeyboardAvoidingView>
    </View>
  );
}

function DesignNotice(props: { readonly title: string } & Parameters<typeof DesignMessage>[0]) {
  return (
    <DesignFrame title={props.title}>
      <DesignMessage {...props} />
    </DesignFrame>
  );
}

function DesignMessage(props: {
  readonly heading: string;
  readonly detail: string;
  readonly onRetry?: () => void;
}) {
  const gt = useGT();
  return (
    <View
      className="flex-1 items-center justify-center"
      style={{ gap: 8, paddingHorizontal: ND.gutter }}
    >
      <NdText weight="semibold" accessibilityRole="header" className="text-center">
        {props.heading}
      </NdText>
      <NdText size="secondary" className="text-center text-nd-muted">
        {props.detail}
      </NdText>
      {props.onRetry === undefined ? null : (
        <View className="mt-3">
          <Button label={gt`Try again`} onPress={props.onRetry} />
        </View>
      )}
    </View>
  );
}

function DesignLoading() {
  return (
    <View className="flex-1 items-center justify-center">
      <AppActivityIndicator colorClassName="accent-nd-muted" />
    </View>
  );
}

/** One line over the drawing about what is shown, with what to do about it. */
function DesignLine(props: {
  readonly children: string;
  readonly action?: string;
  readonly onAction?: () => void;
}) {
  return (
    <View
      accessibilityLiveRegion="polite"
      className="flex-row items-center justify-center"
      style={{ gap: 12, paddingHorizontal: ND.gutter, paddingVertical: 6 }}
    >
      <NdText size="caption" className="shrink text-center text-nd-muted">
        {props.children}
      </NdText>
      {props.action === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          hitSlop={14}
          onPress={props.onAction}
          className="active:opacity-55"
        >
          <NdText size="caption" weight="semibold">
            {props.action}
          </NdText>
        </Pressable>
      )}
    </View>
  );
}
