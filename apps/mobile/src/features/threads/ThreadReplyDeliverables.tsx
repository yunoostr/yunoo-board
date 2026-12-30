import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  type ReplyDeliverable,
  type ReplyParts,
  splitReplyDeliverables,
} from "@yunoo/client-runtime/reply-deliverables";
import {
  formatFileSize,
  relocatedFileState,
  replyFileKind,
  type ReplyFileKind,
  replyFileState,
  type ReplyFileState,
} from "@yunoo/client-runtime/reply-file-state";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { EMPTY_ASSET_URL_ATOM } from "@yunoo/client-runtime/state/assets";
import type {
  ReplyFileLocation,
  ReplyFileLocationInput,
} from "@yunoo/client-runtime/state/reply-files";
import type { AssetResource, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { hostPreviewMimeTypeFromExtension } from "@yunoo/shared/filePreview";
import { formatBytes } from "@yunoo/shared/formatBytes";
import { fileBasename, workspaceRelativeFilePath } from "@yunoo/shared/path";
import { AsyncResult, Atom } from "effect/reactivity";
import { select, useGT, useLocale, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { cn } from "../../lib/cn";
import { ChatDeliverable } from "../../new-design/chat/ChatDeliverable";
import { useChatDesign } from "../../new-design/chat/chatContext";
import { assetEnvironment } from "../../state/assets";
import { useFilesystemReadAccess } from "../../state/filesystem";
import { replyFileLocationAtom } from "../../state/replyFiles";
import { useKnownPullRequestSummary } from "../../state/use-thread-pr";
import { fileRoutePathSegments } from "../files/filePath";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import type { useFileShare } from "./useFileChipShare";

const NO_LOCATION_ATOM = Atom.make(AsyncResult.initial<ReplyFileLocation, never>(false));
const NO_DELIVERABLES: ReplyParts["deliverables"] = [];

const partsByRow = new WeakMap<
  object,
  { readonly text: string; readonly cwd: string; readonly parts: ReplyParts }
>();

/**
 * A finished reply, apart from what it hands over. All of it stays in the body until then. The
 * answer is kept with its row: a list renders its rows again far more often than a reply changes.
 */
export function replyPartsOf(row: object, text: string, cwd: string | null): ReplyParts {
  if (cwd === null) return { body: text, deliverables: NO_DELIVERABLES };
  const known = partsByRow.get(row);
  if (known?.text === text && known.cwd === cwd) return known.parts;
  const parts = splitReplyDeliverables(text, cwd);
  partsByRow.set(row, { text, cwd, parts });
  return parts;
}

const FILE_ICONS: Record<ReplyFileKind, AppSymbolName> = {
  text: "doc.text",
  document: "doc.text",
  pdf: "doc.text",
  spreadsheet: "tablecells",
  slides: "rectangle.on.rectangle",
  image: "photo",
  video: "play.rectangle",
  audio: "music.note",
  web: "globe",
  archive: "archivebox.fill",
  other: "doc",
};

/** Hermes may format a unit as a bare number, which would say nothing. */
function fileSizeText(byteLength: number, locale: string): string {
  const text = formatFileSize(byteLength, locale);
  return /\p{L}/u.test(text) ? text : formatBytes(byteLength);
}

interface ReplyDeliverablesProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly cwd: string;
  readonly deliverables: ReadonlyArray<ReplyDeliverable>;
  readonly reply: ReplyFileLocationInput["reply"];
  readonly onShareFile: ReturnType<typeof useFileShare>;
  readonly onOpenPullRequest: (url: string) => void;
  /** The file's own link, for what a row cannot open. */
  readonly renderLink: (markdown: string) => ReactNode;
}

/** The files and pull requests a reply hands over, one row each, as on web. */
export function ThreadReplyDeliverables(props: ReplyDeliverablesProps) {
  const inChatDesign = useChatDesign() !== null;
  if (inChatDesign) {
    return (
      <View className="w-full gap-1 pt-1">
        {props.deliverables.map((entry) =>
          entry.kind === "file" ? (
            <ReplyFileRow key={`${entry.path}\n${entry.text}`} {...props} file={entry} />
          ) : (
            <ReplyChangeRequestRow
              key={`${entry.url}\n${entry.text}`}
              {...props}
              url={entry.url}
              text={entry.text}
            />
          ),
        )}
      </View>
    );
  }
  return (
    <View className="mt-3 w-full overflow-hidden rounded-2xl border border-border-subtle">
      {props.deliverables.map((entry, index) => (
        <View
          key={`${entry.kind === "file" ? entry.path : entry.url}\n${entry.text}`}
          className={cn(index > 0 && "border-t border-border-subtle")}
        >
          {entry.kind === "file" ? (
            <ReplyFileRow {...props} file={entry} />
          ) : (
            <ReplyChangeRequestRow {...props} url={entry.url} text={entry.text} />
          )}
        </View>
      ))}
    </View>
  );
}

interface DeliverableRowProps {
  readonly icon: AppSymbolName;
  readonly iconClassName?: string;
  readonly name: string;
  /** What the agent wrote on the link, beyond the name. */
  readonly text: string | null;
  /** One line, whatever it says, so an answer that comes late moves nothing. */
  readonly detail: string;
  readonly action: string | null;
  readonly actionLabel: string;
  readonly onPress: () => void;
  readonly trailing?: ReactNode;
  /** The link to show instead, at the height the row already had. */
  readonly link?: ReactNode;
  /** The color of `icon` in the new design. */
  readonly chatIconClassName?: string | undefined;
  /** A shorter `detail` for the new design, whose label keeps the whole one. */
  readonly chatDetail?: string;
}

function DeliverableRow(props: DeliverableRowProps) {
  const inChatDesign = useChatDesign() !== null;
  const { link = null } = props;
  if (inChatDesign) {
    return (
      <ChatDeliverable
        icon={props.icon}
        iconClassName={props.chatIconClassName}
        name={props.name}
        text={props.text}
        detail={props.chatDetail ?? props.detail}
        label={[props.actionLabel, props.text, props.detail]
          .filter((part) => part !== null)
          .join(", ")}
        onPress={props.onPress}
        trailing={props.trailing}
        link={link}
      />
    );
  }
  return (
    <View>
      <View
        className={cn("min-h-[60px] flex-row items-center", link !== null && "opacity-0")}
        pointerEvents={link === null ? "auto" : "none"}
        accessibilityElementsHidden={link !== null}
        importantForAccessibility={link === null ? "auto" : "no-hide-descendants"}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[props.actionLabel, props.text, props.detail]
            .filter((part) => part !== null)
            .join(", ")}
          onPress={props.onPress}
          className="min-h-[60px] min-w-0 flex-1 flex-row items-center gap-3 py-2.5 pl-3.5 pr-2 active:opacity-70"
        >
          <SymbolView
            name={props.icon}
            size={20}
            tintColorClassName={props.iconClassName ?? "accent-icon-subtle"}
            type="monochrome"
          />
          <View className="min-w-0 flex-1">
            <Text numberOfLines={1} className="font-yunoo-medium text-base text-foreground">
              {props.name}
            </Text>
            {props.text === null ? null : (
              <Text className="text-sm text-foreground">{props.text}</Text>
            )}
            <Text numberOfLines={1} className="text-sm text-foreground-muted">
              {props.detail}
            </Text>
          </View>
          {props.action === null ? null : (
            <Text className="shrink-0 px-1 font-yunoo-medium text-sm text-foreground-secondary">
              {props.action}
            </Text>
          )}
        </Pressable>
        {props.trailing}
      </View>
      {link === null ? null : (
        <View className="absolute inset-0 justify-center px-3.5">{link}</View>
      )}
    </View>
  );
}

function ReplyFileRow({
  environmentId,
  threadId,
  cwd,
  file,
  reply,
  onShareFile,
  renderLink,
}: ReplyDeliverablesProps & {
  readonly file: Extract<ReplyDeliverable, { readonly kind: "file" }>;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const navigation = useNavigation();
  const access = useFilesystemReadAccess(environmentId);
  const resourceAt = (path: string): AssetResource => ({
    _tag: "workspace-file",
    threadId,
    path,
    disposition: "attachment",
  });
  const targetAt = (path: string) => ({ environmentId, input: { resource: resourceAt(path) } });
  // The server's answer to the download itself, so a row never offers what a tap would refuse.
  const written = replyFileState(
    access,
    useAtomValue(
      access.canReadFiles ? assetEnvironment.createUrl(targetAt(file.path)) : EMPTY_ASSET_URL_ATOM,
    ),
  );
  // Agents often write a path from the folder they work in: look where the link would.
  const location = useAtomValue(
    written.kind === "missing"
      ? replyFileLocationAtom({
          environmentId,
          input: { threadId, cwd, path: file.path, relativePath: file.relativePath, reply },
        })
      : NO_LOCATION_ATOM,
  );
  const foundPath =
    written.kind === "missing" && location._tag === "Success" && location.value.kind === "found"
      ? location.value.path
      : null;
  const foundResult = useAtomValue(
    foundPath === null ? EMPTY_ASSET_URL_ATOM : assetEnvironment.createUrl(targetAt(foundPath)),
  );
  const state =
    written.kind === "missing"
      ? relocatedFileState(location, () => replyFileState(access, foundResult))
      : written;
  const path = foundPath ?? file.path;
  const [sharing, setSharing] = useState(false);
  const name = fileBasename(path);
  const { kind, label } = replyFileKind(name);
  const ready = state !== "link" && state.kind === "ready";

  const refusal: Record<
    Exclude<ReplyFileState["kind"], "ready" | "offline" | "checking">,
    string
  > = {
    "no-access": gt`This device is not allowed to read files`,
    missing: gt`File not found`,
    outside: gt`Outside the project, so it cannot be opened from here`,
    unreadable: gt`Could not read this file.`,
  };
  const detail =
    state === "link" || state.kind === "checking"
      ? m(label)
      : state.kind === "ready"
        ? gt`${{ kind: m(label) }}, ${{ size: fileSizeText(state.byteLength, locale) }}`
        : state.kind === "offline"
          ? state.reason
          : refusal[state.kind];

  const open = () => {
    if (state === "link" || state.kind === "checking") return;
    if (state.kind !== "ready") {
      // One line may cut the reason short: a tap says it whole.
      Dialog.alert(name, detail);
      return;
    }
    navigation.navigate("ThreadFile", {
      environmentId: String(environmentId),
      threadId: String(threadId),
      path: fileRoutePathSegments(workspaceRelativeFilePath(path, cwd) ?? path),
    });
  };
  const share = async () => {
    setSharing(true);
    const dot = name.lastIndexOf(".");
    await onShareFile({
      name,
      mimeType:
        (dot < 0 ? null : hostPreviewMimeTypeFromExtension(name.slice(dot))) ??
        "application/octet-stream",
      resource: resourceAt(path),
    });
    setSharing(false);
  };

  return (
    <DeliverableRow
      icon={FILE_ICONS[kind]}
      name={name}
      text={file.text}
      detail={detail}
      action={ready ? gt({ context: "verb, opens a file" })`Open` : null}
      actionLabel={ready ? gt`Open ${{ title: name }}` : name}
      onPress={open}
      trailing={
        ready ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Share ${{ name }}`}
            accessibilityState={{ disabled: sharing, busy: sharing }}
            disabled={sharing}
            onPress={() => void share()}
            className="size-12 items-center justify-center active:opacity-70"
          >
            {sharing ? (
              <AppActivityIndicator colorClassName="accent-foreground-muted" />
            ) : (
              <SymbolView
                name="square.and.arrow.up"
                size={18}
                tintColorClassName="accent-icon"
                type="monochrome"
              />
            )}
          </Pressable>
        ) : null
      }
      link={state === "link" ? renderLink(file.markdown) : null}
    />
  );
}

const CHANGE_REQUEST_LOOK = {
  open: {
    icon: PullRequestGlyph.pullRequest,
    className: "accent-adaptive-emerald-600-400",
    chatClassName: "accent-nd-positive",
  },
  draft: {
    icon: PullRequestGlyph.draft,
    className: "accent-foreground-muted",
    chatClassName: "accent-nd-muted",
  },
  merged: {
    icon: PullRequestGlyph.merged,
    className: "accent-adaptive-violet-600-400",
    chatClassName: "accent-nd-merged",
  },
  closed: {
    icon: PullRequestGlyph.closed,
    className: "accent-adaptive-rose-600-400",
    chatClassName: "accent-nd-negative",
  },
} as const;

function ReplyChangeRequestRow(
  props: Pick<ReplyDeliverablesProps, "onOpenPullRequest"> & {
    readonly url: string;
    readonly text: string | null;
  },
) {
  const link = sourceControlClients.parseChangeRequestUrl(props.url)?.link ?? null;
  return link === null ? null : <KnownChangeRequestRow {...props} link={link} />;
}

function KnownChangeRequestRow({
  link,
  url,
  text,
  onOpenPullRequest,
}: Pick<ReplyDeliverablesProps, "onOpenPullRequest"> & {
  readonly link: Parameters<typeof useKnownPullRequestSummary>[0];
  readonly url: string;
  readonly text: string | null;
}) {
  const gt = useGT();
  const pr = useKnownPullRequestSummary(link);
  const term = changeRequestTermKind(
    (sourceControlClients.findByChangeRequestUrl(url) ?? sourceControlClients.get(undefined))
      .changeRequest,
  );
  const state =
    pr === null ? null : pr.state === "open" && pr.isDraft === true ? "draft" : pr.state;
  const checks = {
    passing: gt({ context: "after a pull request's number" })`checks passed`,
    failing: gt({ context: "after a pull request's number" })`checks failed`,
    pending: gt({ context: "after a pull request's number" })`checks running`,
  };
  const states = {
    open: gt({ context: "after a pull request's number" })`open`,
    draft: gt({ context: "after a pull request's number" })`draft`,
    merged: gt({ context: "after a pull request's number" })`merged`,
    closed: gt({ context: "after a pull request's number" })`closed`,
  };
  const status =
    pr?.state === "open" && pr.checksState
      ? checks[pr.checksState]
      : state === null
        ? null
        : states[state];
  const { number } = link;
  const chatStates = {
    open:
      pr?.checksState === "failing"
        ? gt`Checks failed`
        : pr?.checksState === "pending"
          ? gt`Checks running`
          : gt({ context: "state of a pull request" })`Ready to review`,
    draft: gt({ context: "state of a pull request" })`Draft`,
    merged: gt({ context: "state of a pull request" })`Merged`,
    closed: gt({ context: "state of a pull request" })`Closed`,
  };
  const name = pr?.title ?? text ?? `${link.repository}#${number}`;
  const look = state === null ? null : CHANGE_REQUEST_LOOK[state];
  return (
    <DeliverableRow
      icon={look?.icon ?? PullRequestGlyph.pullRequest}
      {...(look === null ? {} : { iconClassName: look.className })}
      chatIconClassName={look?.chatClassName}
      {...(state === null ? {} : { chatDetail: chatStates[state] })}
      name={name}
      text={name === text ? null : text}
      detail={
        status === null
          ? gt`${select(
              { term },
              { mr: "Merge request", cr: "Change request", other: "Pull request" },
            )} #${{ number }}`
          : gt`${select(
              { term },
              { mr: "Merge request", cr: "Change request", other: "Pull request" },
            )} #${{ number }}, ${{ state: status }}`
      }
      action={
        pr?.state === "open"
          ? gt({ context: "verb, reads a pull request" })`Review`
          : gt({ context: "verb, opens a pull request" })`Open`
      }
      actionLabel={
        pr?.state === "open" ? gt`Review ${{ title: name }}` : gt`Open ${{ title: name }}`
      }
      onPress={() => onOpenPullRequest(url)}
    />
  );
}
