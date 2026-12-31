import { useAtomValue } from "@effect/atom-react";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Image, Pressable, ScrollView, View } from "react-native";

import type { ThreadDotState } from "@yunoo/client-runtime/state/thread-dot";
import { ThreadDot } from "../../components/ThreadDot";
import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { Sheet } from "../../components/ui/Sheet";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { ChatSheet } from "../../new-design/chat/ChatSheet";
import { useChatDesign, useCloseChatSheet } from "../../new-design/chat/chatContext";
import { ND } from "../../new-design/metrics";
import { NdText } from "../../new-design/NdText";
import { issueEnvironment } from "../../state/issues";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { issueStatus } from "../issues/issuePresentation";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { LinkBadgeFeed, OpenLink } from "./linkBadgeFeed";
import { linkNameQuestion, linkNamesAtom, type LinkName } from "./linkNames";
import { LINEAR_TINT, webLinkIcon } from "./webLinkIcon";

const PULL_REQUEST_STATE = {
  open: {
    label: msg({ context: "pull request state" })`Open`,
    icon: PullRequestGlyph.pullRequest,
    tint: "accent-nd-positive",
  },
  draft: {
    label: msg({ context: "pull request state" })`Draft`,
    icon: PullRequestGlyph.draft,
    tint: "accent-nd-muted",
  },
  merged: {
    label: msg({ context: "pull request state" })`Merged`,
    icon: PullRequestGlyph.merged,
    tint: "accent-nd-merged",
  },
  closed: {
    label: msg({ context: "pull request state" })`Closed`,
    icon: PullRequestGlyph.closed,
    tint: "accent-nd-negative",
  },
} as const satisfies Record<
  NonNullable<LinkName["pullRequestState"]>,
  { label: string | Msg; icon: AppSymbolName; tint: string }
>;

/** The mark an issue of Yunoo has for the same kind of state. */
const LINEAR_STATUS_DOT: Record<string, ThreadDotState["dot"]> = {
  triage: "queued",
  backlog: "queued",
  unstarted: "replied",
  started: "working",
  completed: "done",
  canceled: "stopped",
  duplicate: "stopped",
};

/** What a link leads to, from the bottom of the conversation: its whole name and real address. */
export function LinkBadgeSheet(props: { readonly feed: LinkBadgeFeed }) {
  const { feed } = props;
  const chat = useChatDesign();
  const link = useSyncExternalStore(feed.subscribe, feed.openLink);
  if (link === null) return null;
  const key = `${link.row} ${link.href}`;
  if (chat === null) return <AppLinkSheet key={key} link={link} onClosed={() => feed.open(null)} />;
  return (
    <ChatSheet key={key} onClosed={() => feed.open(null)}>
      <ChatLinkSheetBody link={link} />
    </ChatSheet>
  );
}

/** In the current design. */
function AppLinkSheet(props: { readonly link: OpenLink; readonly onClosed: () => void }) {
  const { link } = props;
  const gt = useGT();
  const [open, setOpen] = useState(true);
  const afterwards = useRef<(() => void) | undefined>(undefined);
  const close = (then?: () => void) => {
    if (!open) return;
    afterwards.current = then;
    setOpen(false);
  };
  return (
    <Sheet
      title={gt`Link`}
      open={open}
      onClose={() => {
        props.onClosed();
        afterwards.current?.();
      }}
    >
      <ScrollView contentInsetAdjustmentBehavior="automatic">
        <LinkSheetBody link={link} onFollow={() => close(link.follow)} onCopied={() => close()} />
      </ScrollView>
    </Sheet>
  );
}

function ChatLinkSheetBody({ link }: { readonly link: OpenLink }) {
  const close = useCloseChatSheet();
  return <LinkSheetBody link={link} onFollow={() => close(link.follow)} onCopied={() => close()} />;
}

interface LinkState {
  readonly label: string;
  readonly mark: ReactNode;
}

function LinkSheetBody(props: {
  readonly link: OpenLink;
  readonly onFollow: () => void;
  readonly onCopied: () => void;
}) {
  const { link } = props;
  const { href, target, environmentId } = link;
  const gt = useGT();
  const m = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const question = linkNameQuestion(href, link);
  const name = useAtomValue(
    linkNamesAtom(environmentId, question === null ? [] : [question]),
    (names): LinkName | undefined => names[href],
  );
  const linear = name?.linear?.summary ?? null;
  // Read from its host now that someone asks to see it, never to draw the badge.
  const pullRequest = useEnvironmentQuery(
    link.pullRequest === null || target.kind === "linear"
      ? null
      : composerPullRequests.previewCard({ environmentId, input: link.pullRequest }),
  );
  const isIssue = link.issue !== null && linear === null && link.pullRequest === null;
  const issue = useEnvironmentQuery(
    isIssue && link.issue !== null
      ? issueEnvironment.detail({ environmentId, input: link.issue })
      : null,
  );

  const { number } = target.kind === "site" ? { number: null } : target;
  const kind =
    target.kind === "linear"
      ? target.reference.type === "project"
        ? gt`Linear project`
        : gt`Linear issue`
      : target.kind === "pull-request"
        ? gt`Pull request`
        : target.kind === "issue"
          ? gt`Issue`
          : gt`Website`;
  const title =
    target.kind === "site"
      ? target.host
      : (linear?.title ??
        pullRequest.data?.title ??
        issue.data?.title ??
        name?.title ??
        (target.kind === "linear" ? target.guess || kind : target.repository));

  let state: LinkState | null = null;
  const pullRequestState = pullRequest.data
    ? pullRequest.data.state === "open" && pullRequest.data.isDraft
      ? "draft"
      : pullRequest.data.state
    : name?.pullRequestState;
  if (linear?.status) {
    state = {
      label: linear.status.name,
      mark: (
        <ThreadDot
          state={{
            dot: LINEAR_STATUS_DOT[linear.status.type] ?? "replied",
            detail: null,
            connection: null,
          }}
          color={linear.status.color}
          size={16}
        />
      ),
    };
  } else if (pullRequestState !== undefined) {
    const { label, icon, tint } = PULL_REQUEST_STATE[pullRequestState];
    state = {
      label: m(label),
      mark: <SymbolView name={icon} size={16} tintColorClassName={tint} />,
    };
  } else if (issue.data) {
    const { label, icon, tint } = issueStatus(issue.data.state);
    state = { label, mark: <SymbolView name={icon} size={16} tintColorClassName={tint} /> };
  }
  const details = [
    linear?.person,
    linear?.project,
    linear === null && target.kind !== "linear" && target.kind !== "site"
      ? target.repository
      : null,
  ].filter((detail) => detail != null && detail !== "" && detail !== title);

  const note =
    linear !== null || target.kind === "site" || pullRequest.data !== null || issue.data !== null
      ? null
      : pullRequest.isPending || issue.isPending
        ? gt`Reading the page…`
        : target.kind !== "linear"
          ? gt`Yunoo has not read this page.`
          : name?.linear == null
            ? gt`Name read from the address.`
            : name.linear.connected
              ? gt`Name read from the address. This page is not in Yunoo's copy of Linear.`
              : gt`Name read from the address. Linear is not connected.`;

  const icon = webLinkIcon(target, name);
  return (
    <View className="pb-3 pt-2" style={{ paddingHorizontal: ND.gutter }}>
      <View className="flex-row items-center gap-2">
        <Image
          source={icon.source}
          style={{ width: 16, height: 16 }}
          // Linear and a logo with its own colors keep them; the state below has the color of the rest.
          {...(target.kind === "linear"
            ? { tintColor: LINEAR_TINT[themeAppearance] }
            : icon.tint === null
              ? {}
              : { tintColorClassName: "accent-nd-muted" })}
        />
        <NdText size="secondary" className="min-w-0 shrink text-nd-muted">
          {number === null ? kind : `${kind} · ${number}`}
        </NdText>
      </View>
      <NdText accessibilityRole="header" selectable weight="semibold" className="mt-1.5 text-xl">
        {title}
      </NdText>
      {state === null && details.length === 0 ? null : (
        <View className="mt-1.5 flex-row items-center gap-2">
          {state?.mark}
          <NdText size="secondary" className="min-w-0 shrink text-nd-muted">
            {state === null ? null : <NdText size="secondary">{state.label}</NdText>}
            {state === null || details.length === 0 ? null : " · "}
            {details.join(" · ")}
          </NdText>
        </View>
      )}
      {note === null ? null : (
        <NdText size="note" className="mt-1.5 text-nd-muted">
          {note}
        </NdText>
      )}
      <NdText
        size="note"
        selectable
        className="mt-3 font-mono text-nd-muted"
        style={{ writingDirection: "ltr" }}
      >
        {href}
      </NdText>
      <View className="mt-4 flex-row flex-wrap gap-2">
        <SheetButton
          icon="arrow.up.right"
          label={gt({ context: "verb, opens a link" })`Open`}
          onPress={props.onFollow}
        />
        <SheetButton
          icon="doc.on.doc"
          label={gt`Copy address`}
          onPress={() => {
            copyTextWithHaptic(href, { target: "link" });
            props.onCopied();
          }}
        />
      </View>
    </View>
  );
}

function SheetButton(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className="flex-row items-center gap-2 rounded-full border border-nd-fill px-4 active:opacity-55"
      style={{ minHeight: ND.touch }}
    >
      <SymbolView name={props.icon} size={18} tintColorClassName="accent-nd-text" />
      <NdText weight="medium" className="shrink">
        {props.label}
      </NdText>
    </Pressable>
  );
}
