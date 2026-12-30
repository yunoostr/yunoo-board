import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  splitReplyDeliverables,
  type ReplyDeliverable,
  type ReplyParts,
} from "@yunoo/client-runtime/reply-deliverables";
import type {
  ReplyFileLocation,
  ReplyFileLocationInput,
} from "@yunoo/client-runtime/state/reply-files";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { EMPTY_ASSET_URL_ATOM } from "@yunoo/client-runtime/state/assets";
import { agentWorkingDirectories } from "@yunoo/client-runtime/workspace-basename-lookup";
import type { AssetResource, EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { fileBasename, workspaceRelativeFilePath } from "@yunoo/shared/path";
import { AsyncResult, Atom } from "effect/reactivity";
import { select, useGT, useLocale, useMessages } from "gt-react";
import { DownloadIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { useClientSettings } from "~/hooks/useSettings";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { assetEnvironment } from "~/state/assets";
import { readThreadTurnItems, useQuietThreadShell } from "~/state/entities";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { useLinkedThreadPullRequestSummary } from "~/state/pullRequests";
import { replyFileLocationAtom } from "~/state/replyFiles";
import { serverEnvironment } from "~/state/server";
import { readPreparedConnection } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

import ChatMarkdown from "../ChatMarkdown";
import { downloadMedia } from "../media/mediaContent";
import { changeRequestTermKind } from "../pullRequest/changeRequestTerm";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { resolvePullRequestState } from "../pullRequest/pullRequestPresentation";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import {
  fileKindPresentation,
  formatFileSize,
  relocatedFileState,
  replyFileState,
  type ReplyFileState,
} from "./ReplyDeliverables.logic";

const NO_LOCATION_ATOM = Atom.make(AsyncResult.initial<ReplyFileLocation, never>(false));

// Its own atom: every provider status push replaces the config, and each reply reads this.
const signsWorkspaceDownloadsAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make(
    (get) =>
      get(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
        .workspaceFileDownloads === true,
  ),
);

/** A finished reply, apart from what it hands over. All of it stays in the body until then. */
export function useReplyParts(input: {
  text: string;
  streaming: boolean;
  cwd: string | undefined;
  threadRef: ScopedThreadRef | null;
}): ReplyParts {
  const { text, streaming, cwd, threadRef } = input;
  const supported = useAtomValue(signsWorkspaceDownloadsAtom(threadRef?.environmentId ?? null));
  return splitReplyDeliverables(text, !streaming && supported ? cwd : undefined);
}

type ReplySource = ReplyFileLocationInput["reply"];

/** The files and pull requests a reply hands over, one row each. */
export function ReplyDeliverables({
  threadRef,
  cwd,
  deliverables,
  reply = null,
  className,
}: {
  threadRef: ScopedThreadRef | null;
  cwd: string | undefined;
  deliverables: ReadonlyArray<ReplyDeliverable>;
  reply?: ReplySource;
  className?: string;
}) {
  if (deliverables.length === 0 || threadRef === null || cwd === undefined) return null;
  return (
    <ul className={cn("divide-y divide-border/60 rounded-xl border border-border/70", className)}>
      {deliverables.map((entry) =>
        entry.kind === "file" ? (
          <ReplyFileRow
            key={`${entry.path}\n${entry.text}`}
            threadRef={threadRef}
            cwd={cwd}
            file={entry}
            reply={reply}
          />
        ) : (
          <ReplyChangeRequestRow
            key={`${entry.url}\n${entry.text}`}
            threadRef={threadRef}
            url={entry.url}
            text={entry.text}
          />
        ),
      )}
    </ul>
  );
}

function DeliverableRow({
  icon,
  name,
  isNameFindable = true,
  text,
  source,
  detail,
  actions,
  hasActions = true,
  link = null,
}: {
  icon: ReactNode;
  name: string;
  /** Thread find counts the words of the link this row replaces, and only those light up. */
  isNameFindable?: boolean;
  /** What the agent wrote on the link, beyond the name. */
  text: string | null;
  /** The path or address behind the name. */
  source: string;
  /** One line, whatever it says, so an answer that comes late moves nothing. */
  detail: ReactNode;
  actions: ReactNode;
  /** False hides the actions and keeps their place, so the text above never wraps anew. */
  hasActions?: boolean;
  /** The link to show instead, at the height the row already had. */
  link?: ReactNode;
}) {
  const newDesign = useClientSettings((settings) => settings.newDesignEnabled);
  return (
    <li className="grid items-center text-sm *:[grid-area:1/1]">
      <div
        className={cn(
          "flex items-center gap-3 ps-3.5",
          newDesign ? "min-h-11.5 pe-2.5" : "min-h-13 pe-2",
          link !== null && "invisible",
        )}
      >
        {icon}
        <div
          className={cn(
            "grid min-w-0 flex-1 gap-x-3 py-2",
            newDesign
              ? "grid-cols-[minmax(0,1fr)_minmax(0,auto)_auto]"
              : "grid-cols-[minmax(0,1fr)_auto]",
          )}
        >
          <div className={cn("min-w-0", newDesign && "self-center")}>
            <SharedTooltipTrigger
              render={
                <span
                  dir="auto"
                  data-thread-find-text={(isNameFindable && link === null) || undefined}
                  className={cn(
                    "block w-fit max-w-full truncate",
                    newDesign ? "text-nd-body" : "font-medium",
                  )}
                />
              }
              label={source}
              variant="path"
            >
              {name}
            </SharedTooltipTrigger>
            {text === null ? null : (
              <span
                dir="auto"
                data-thread-find-text={link === null || undefined}
                className="block text-xs"
              >
                {text}
              </span>
            )}
          </div>
          {/* Without buttons it runs over their place, to say more of why the file cannot open. */}
          <span
            className={cn(
              "truncate text-xs text-muted-foreground",
              newDesign
                ? "col-start-2 row-start-1 self-center"
                : cn("row-start-2", hasActions ? "col-start-1" : "col-span-full"),
            )}
          >
            {detail}
          </span>
          <div
            data-reply-deliverable-actions=""
            className={cn(
              "flex items-center gap-3 self-center",
              newDesign ? "col-start-3 row-start-1" : "col-start-2 row-span-2 row-start-1",
              !hasActions && (newDesign ? "hidden" : "invisible"),
            )}
          >
            {actions}
          </div>
        </div>
      </div>
      {link === null ? null : (
        <div data-thread-find-text="true" className="min-w-0 px-3.5">
          {link}
        </div>
      )}
    </li>
  );
}

function ReplyFileRow({
  threadRef,
  cwd,
  file,
  reply,
}: {
  threadRef: ScopedThreadRef;
  cwd: string;
  file: Extract<ReplyDeliverable, { kind: "file" }>;
  reply: ReplySource;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const newDesign = useClientSettings((settings) => settings.newDesignEnabled);
  const { environmentId, threadId } = threadRef;
  const access = useFilesystemReadAccess(environmentId, m);
  const targetAt = (path: string) => {
    const resource: AssetResource = {
      _tag: "workspace-file",
      threadId,
      path,
      disposition: "attachment",
    };
    return { environmentId, input: { resource } };
  };
  // The server's answer to the download itself, so a row never offers what a click would refuse.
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
  const target = targetAt(path);
  const sign = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const [downloading, setDownloading] = useState(false);
  const name = fileBasename(path);
  const { Icon, label } = fileKindPresentation(name);

  // A refusal here also updates the row, which then says why and drops its buttons.
  const open = async () => {
    if ((await sign(target))._tag === "Failure") return;
    useRightPanelStore.getState().openFile(threadRef, workspaceRelativeFilePath(path, cwd) ?? path);
  };
  const download = async () => {
    setDownloading(true);
    const signed = await sign(target);
    if (signed._tag === "Success") {
      const httpBaseUrl = readPreparedConnection(environmentId)?.httpBaseUrl;
      const url = httpBaseUrl && resolveAssetUrl(httpBaseUrl, signed.value.relativeUrl);
      const failure = url
        ? await downloadMedia(url, name).then(
            () => null,
            (cause) => thrownErrorMessage(cause, m) ?? gt`Please try again.`,
          )
        : gt`Reconnect to the environment and try again.`;
      if (failure !== null) {
        toastManager.add({
          type: "error",
          title: gt`Could not download file`,
          description: failure,
        });
      }
    }
    setDownloading(false);
  };

  const refusal: Record<Exclude<ReplyFileState["kind"], "ready" | "offline">, string> = {
    checking: m(label),
    "no-access": gt`This device is not allowed to read files`,
    missing: gt`File not found`,
    outside: gt`Outside the project, so it cannot be opened from here`,
    unreadable: gt`Could not read this file.`,
  };

  return (
    <DeliverableRow
      icon={<Icon aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />}
      name={name}
      text={file.text}
      source={path}
      detail={
        state === "link" ? (
          m(label)
        ) : state.kind === "ready" ? (
          gt`${{ kind: m(label) }}, ${{ size: formatFileSize(state.byteLength, locale) }}`
        ) : state.kind === "offline" ? (
          <span className="whitespace-normal">{state.reason}</span>
        ) : (
          refusal[state.kind]
        )
      }
      hasActions={state !== "link" && state.kind === "ready"}
      link={
        state === "link" ? (
          <ChatMarkdown
            className="chat-reply"
            text={file.markdown}
            cwd={cwd}
            threadRef={threadRef}
            agentDirectories={() =>
              reply === null ? [] : agentWorkingDirectories(readThreadTurnItems(threadRef), reply)
            }
          />
        ) : null
      }
      actions={
        <>
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="ghost-muted"
                disabled={downloading}
                aria-label={gt`Download ${{ label: name }}`}
                onClick={() => void download()}
              />
            }
            label={gt({ context: "verb, saves a file" })`Download`}
          >
            {downloading ? <Spinner className="size-4" /> : <DownloadIcon className="size-4" />}
          </SharedTooltipTrigger>
          <Button
            type="button"
            size="sm"
            variant={newDesign ? "outline" : "ghost"}
            aria-label={gt`Open ${{ title: name }}`}
            onClick={() => void open()}
          >
            {gt({ context: "verb, opens a file" })`Open`}
          </Button>
        </>
      }
    />
  );
}

function ReplyChangeRequestRow({
  threadRef,
  url,
  text,
}: {
  threadRef: ScopedThreadRef;
  url: string;
  text: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const openPrLink = useOpenPrLink(threadRef);
  const newDesign = useClientSettings((settings) => settings.newDesignEnabled);
  const thread = useQuietThreadShell(threadRef);
  const link = sourceControlClients.parseChangeRequestUrl(url)?.link ?? null;
  // Only what Yunoo already holds: the thread's saved link and the answers other views got.
  // A reply on screen asks the host nothing.
  const known = useLinkedThreadPullRequestSummary(
    threadRef.environmentId,
    thread?.projectId ?? null,
    link,
  );
  if (link === null) return null;
  const saved = thread?.pullRequests?.find(
    (candidate) =>
      candidate.host === link.host &&
      candidate.repository === link.repository &&
      candidate.number === link.number,
  )?.snapshot;
  const pr = known ?? saved ?? null;
  const presentation =
    pr === null
      ? null
      : resolvePullRequestState({ state: pr.state, isDraft: pr.isDraft === true }, m);
  const Icon = presentation?.Icon ?? PullRequestGlyph.pullRequest;
  const term = changeRequestTermKind(
    (sourceControlClients.findByChangeRequestUrl(url) ?? sourceControlClients.get(undefined))
      .changeRequest,
  );
  const number = link.number;
  const reference = gt`${select(
    { term },
    { mr: "Merge request", cr: "Change request", other: "Pull request" },
  )} #${{ number }}`;
  const checks = {
    passing: gt({ context: "after a pull request's number" })`checks passed`,
    failing: gt({ context: "after a pull request's number" })`checks failed`,
    pending: gt({ context: "after a pull request's number" })`checks running`,
  };
  const status =
    pr?.state === "open" && pr.checksState
      ? checks[pr.checksState]
      : presentation?.label.toLowerCase();
  const title = pr?.title ?? null;
  const name = title ?? text ?? `${link.repository}#${number}`;
  const description =
    status === undefined
      ? reference
      : gt`${select(
          { term },
          { mr: "Merge request", cr: "Change request", other: "Pull request" },
        )} #${{ number }}, ${{ state: status }}`;
  const size =
    newDesign && pr?.additions !== undefined && pr.deletions !== undefined
      ? { additions: pr.additions, deletions: pr.deletions }
      : null;

  return (
    <DeliverableRow
      icon={
        <Icon
          aria-hidden
          className={cn(
            "size-4.5 shrink-0",
            presentation?.toneClassName ?? "text-muted-foreground",
          )}
        />
      }
      name={name}
      isNameFindable={name === text}
      text={name === text ? null : text}
      source={url}
      detail={
        size === null ? (
          description
        ) : (
          // The icon has the state; the words behind it stay one hover away.
          <SharedTooltipTrigger
            render={<span className="flex gap-2 font-mono" aria-description={description} />}
            label={description}
          >
            <span className="text-nd-added">+{size.additions}</span>
            <span className="text-nd-removed">-{size.deletions}</span>
          </SharedTooltipTrigger>
        )
      }
      actions={
        <Button
          type="button"
          size="sm"
          variant={newDesign ? "outline" : "ghost"}
          aria-label={
            pr?.state === "open" ? gt`Review ${{ title: name }}` : gt`Open ${{ title: name }}`
          }
          onClick={(event) => openPrLink(event, url)}
        >
          {pr?.state === "open"
            ? gt({ context: "verb, reads a pull request" })`Review`
            : gt({ context: "verb, opens a pull request" })`Open`}
        </Button>
      }
    />
  );
}
