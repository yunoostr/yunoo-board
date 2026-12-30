import { useAtomValue } from "@effect/atom-react";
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
import type { AssetResource, ScopedThreadRef, ThreadPullRequestKey } from "@yunoo/contracts";
import { hostPreviewMimeTypeFromExtension } from "@yunoo/shared/filePreview";
import { formatBytes } from "@yunoo/shared/formatBytes";
import { fileBasename, workspaceRelativeFilePath } from "@yunoo/shared/path";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, select } from "gt-i18n";
import { type ReactNode, useState } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { assetEnvironment, refreshAssetUrl } from "../../state/assets.ts";
import { useFilesystemReadAccess } from "../../state/filesystem.ts";
import { useHeldPullRequest } from "../../state/pullRequestObservations.ts";
import { replyFileLocationAtom } from "../../state/replyFiles.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { alert, shareUrl } from "../../ui/uikit.ts";
import { SHARE_FILE_MAX_BYTES, shareMediaUrl } from "../files/FilePreviews.tsx";
import { changeRequestTermKind } from "../pull-requests/pullRequestPresentation.ts";
import { MessageMarkdown, useThreadLinkPress } from "./MessageMarkdown.tsx";

const NO_LOCATION_ATOM = Atom.make(AsyncResult.initial<ReplyFileLocation, never>(false));
const NO_DELIVERABLES: ReplyParts["deliverables"] = [];
const ROW_HEIGHT = 60;

const partsByRow = new WeakMap<
  object,
  { readonly text: string; readonly cwd: string; readonly parts: ReplyParts }
>();

/**
 * A finished reply, apart from what it hands over. All of it stays in the body until then. The
 * answer is kept with its row: a list draws its rows again far more often than a reply changes.
 */
export function replyPartsOf(row: object, text: string, cwd: string | null): ReplyParts {
  if (cwd === null) return { body: text, deliverables: NO_DELIVERABLES };
  const known = partsByRow.get(row);
  if (known?.text === text && known.cwd === cwd) return known.parts;
  const parts = splitReplyDeliverables(text, cwd);
  partsByRow.set(row, { text, cwd, parts });
  return parts;
}

const FILE_ICONS: Record<ReplyFileKind, string> = {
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
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string;
  readonly deliverables: ReadonlyArray<ReplyDeliverable>;
  readonly reply: ReplyFileLocationInput["reply"];
}

/** The files and pull requests a reply hands over, one row each, as in apps/mobile. */
export function ReplyDeliverables(props: ReplyDeliverablesProps) {
  const theme = useTheme();
  return (
    <View
      layout={{ overflow: "hidden", borderWidth: 1 }}
      style={{ cornerRadius: 16, borderColor: theme.borderSubtle }}
    >
      {props.deliverables.map((entry, index) => (
        <View key={`${entry.kind === "file" ? entry.path : entry.url}\n${entry.text}`}>
          {index === 0 ? null : (
            <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
          )}
          {entry.kind === "file" ? (
            <ReplyFileRow {...props} file={entry} />
          ) : (
            <ReplyChangeRequestRow threadRef={props.threadRef} url={entry.url} text={entry.text} />
          )}
        </View>
      ))}
    </View>
  );
}

function DeliverableRow(props: {
  readonly icon: string;
  readonly iconColor?: string;
  readonly name: string;
  /** What the agent wrote on the link, beyond the name. */
  readonly text: string | null;
  /** One line, whatever it says, so an answer that comes late moves nothing. */
  readonly detail: string;
  readonly action: string | null;
  readonly onPress: () => void;
  readonly trailing?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", minHeight: ROW_HEIGHT }}>
      <Pressable
        onPress={props.onPress}
        layout={{
          flex: 1,
          minWidth: 0,
          minHeight: ROW_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingLeft: 14,
          paddingRight: 8,
          paddingTop: 10,
          paddingBottom: 10,
        }}
      >
        <Icon name={props.icon} size={20} color={props.iconColor ?? theme.iconSubtle} />
        <View layout={{ flex: 1, minWidth: 0 }}>
          <Text fontSize={16} fontWeight="medium" color={theme.foreground} numberOfLines={1}>
            {props.name}
          </Text>
          {props.text === null ? null : (
            <Text fontSize={14} color={theme.foreground}>
              {props.text}
            </Text>
          )}
          <Text fontSize={14} color={theme.muted} numberOfLines={1}>
            {props.detail}
          </Text>
        </View>
        {props.action === null ? null : (
          <Text fontSize={14} fontWeight="medium" color={theme.secondary} numberOfLines={1}>
            {props.action}
          </Text>
        )}
      </Pressable>
      {props.trailing}
    </View>
  );
}

function ReplyFileRow({
  threadRef,
  cwd,
  file,
  reply,
}: ReplyDeliverablesProps & {
  readonly file: Extract<ReplyDeliverable, { readonly kind: "file" }>;
}) {
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { environmentId, threadId } = threadRef;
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

  if (state === "link") {
    // The row cannot open it, so its own link does, at the height the row already had.
    return (
      <View
        layout={{
          minHeight: ROW_HEIGHT,
          justifyContent: "center",
          paddingLeft: 14,
          paddingRight: 14,
        }}
      >
        <MessageMarkdown threadRef={threadRef} text={file.markdown} />
      </View>
    );
  }

  const refusal: Record<
    Exclude<ReplyFileState["kind"], "ready" | "offline" | "checking">,
    string
  > = {
    "no-access": m(msg("This device is not allowed to read files")),
    missing: m(msg("File not found")),
    outside: m(msg("Outside the project, so it cannot be opened from here")),
    unreadable: m(msg("Could not read this file.")),
  };
  const detail =
    state.kind === "checking"
      ? m(label)
      : state.kind === "ready"
        ? m(msg`${{ kind: m(label) }}, ${{ size: fileSizeText(state.byteLength, locale) }}`)
        : state.kind === "offline"
          ? state.reason
          : refusal[state.kind];

  const open = () => {
    if (state.kind === "checking") return;
    if (state.kind !== "ready") {
      // One line may cut the reason short: a tap says it whole.
      alert(name, detail);
      return;
    }
    navigation.push("ThreadFile", {
      environmentId,
      threadId,
      path: workspaceRelativeFilePath(path, cwd) ?? path,
    });
  };
  const share = async (byteLength: number) => {
    if (sharing) return;
    setSharing(true);
    // A signed address does not last: a row left on screen asks for a new one.
    const url = await refreshAssetUrl(environmentId, resourceAt(path));
    if (url === null) {
      alert(
        m(msg("Could not share file")),
        m(msg("The file could not be loaded. Reconnect and try again.")),
      );
    } else if (byteLength > SHARE_FILE_MAX_BYTES) {
      shareUrl(url);
    } else {
      const dot = name.lastIndexOf(".");
      await shareMediaUrl(
        url,
        {
          name,
          mimeType:
            (dot < 0 ? null : hostPreviewMimeTypeFromExtension(name.slice(dot))) ??
            "application/octet-stream",
        },
        m,
      );
    }
    setSharing(false);
  };

  return (
    <DeliverableRow
      icon={FILE_ICONS[kind]}
      name={name}
      text={file.text}
      detail={detail}
      action={state.kind === "ready" ? m(msg({ context: "verb, opens a file" })`Open`) : null}
      onPress={open}
      trailing={
        state.kind === "ready" ? (
          <Pressable
            onPress={() => void share(state.byteLength)}
            layout={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
          >
            {sharing ? (
              <ActivityIndicator />
            ) : (
              <Icon name="square.and.arrow.up" size={18} color={theme.icon} />
            )}
          </Pressable>
        ) : null
      }
    />
  );
}

interface ReplyChangeRequestProps {
  readonly threadRef: ScopedThreadRef;
  readonly url: string;
  readonly text: string | null;
}

function ReplyChangeRequestRow(props: ReplyChangeRequestProps) {
  const link = sourceControlClients.parseChangeRequestUrl(props.url)?.link ?? null;
  return link === null ? null : <HeldChangeRequestRow {...props} link={link} />;
}

function HeldChangeRequestRow({
  threadRef,
  url,
  text,
  link,
}: ReplyChangeRequestProps & { readonly link: ThreadPullRequestKey }) {
  const theme = useTheme();
  const m = useMessages();
  const openLink = useThreadLinkPress(threadRef);
  const pr = useHeldPullRequest(threadRef.environmentId, link);
  const term = changeRequestTermKind(
    (sourceControlClients.findByChangeRequestUrl(url) ?? sourceControlClients.get(undefined))
      .changeRequest.singular,
  );
  const state = pr === null ? null : pr.state === "open" && pr.isDraft ? "draft" : pr.state;
  const checks = {
    passing: m(msg({ context: "after a pull request's number" })`checks passed`),
    failing: m(msg({ context: "after a pull request's number" })`checks failed`),
    pending: m(msg({ context: "after a pull request's number" })`checks running`),
  };
  const states = {
    open: m(msg({ context: "after a pull request's number" })`open`),
    draft: m(msg({ context: "after a pull request's number" })`draft`),
    merged: m(msg({ context: "after a pull request's number" })`merged`),
    closed: m(msg({ context: "after a pull request's number" })`closed`),
  };
  const colors = {
    open: theme.online,
    draft: theme.muted,
    merged: theme.merged,
    closed: theme.closed,
  };
  const status =
    pr?.state === "open" && pr.checksState
      ? checks[pr.checksState]
      : state === null
        ? null
        : states[state];
  const { number } = link;
  const name = pr?.title ?? text ?? `${link.repository}#${number}`;
  return (
    <DeliverableRow
      icon="arrow.triangle.pull"
      {...(state === null ? {} : { iconColor: colors[state] })}
      name={name}
      text={name === text ? null : text}
      detail={
        status === null
          ? m(
              msg`${select({ term }, { mr: "Merge request", cr: "Change request", other: "Pull request" })} #${{ number }}`,
            )
          : m(
              msg`${select({ term }, { mr: "Merge request", cr: "Change request", other: "Pull request" })} #${{ number }}, ${{ state: status }}`,
            )
      }
      action={
        pr?.state === "open"
          ? m(msg({ context: "verb, reads a pull request" })`Review`)
          : m(msg({ context: "verb, opens a pull request" })`Open`)
      }
      onPress={() => openLink(url)}
    />
  );
}
