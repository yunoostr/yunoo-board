import { useAtomValue } from "@effect/atom-react";
import { isStillWaiting, requestsInWait } from "@yunoo/client-runtime/state/botRequests";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { liveThoughtLine } from "@yunoo/client-runtime/work-log/presentation";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  BOT_SILENT_AFTER_MINUTES,
  type Bot,
  type BotId,
  type BotMessage,
  BotSilentTaskError,
  type BotSilentTaskInput,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@yunoo/contracts";
import { part, plural, useGT, useLocale, useMessages } from "gt-react";
import * as Schema from "effect/Schema";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import {
  collapseBotWait,
  expandBotWait,
  rememberWaitHeight,
  rememberWaits,
  useCollapsedBotWait,
  useRememberedWaitHeight,
  useRememberedWaits,
} from "../../botWaitPanelStore";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { botMailEnvironment, useBotsOf } from "../../state/bots";
import {
  type OpenBotRequest,
  useBotMailArrived,
  useBotMailLoading,
  useBotQuestion,
  useBotQuestionsLoading,
  useBotRequests,
} from "../../state/botRequests";
import { useQuietThreadShell, useThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotFace } from "../bots/BotFace";
import type { BouilleState } from "../bots/Bouille";
import { Button, InlineButton } from "../ui/button";
import { toastManager } from "../ui/toast";
import { BotMailBody, type BotMailView } from "./BotMailBody";
import { BotFaces, uniqueBots } from "./BotFaces";
import { BotQuestion } from "./BotQuestion";
import { ComposerBanner } from "./ComposerBanner";

const SHOWN_ROWS = 4;
const NAMED_BOTS = 3;
const HEADER_HEIGHT = "min-h-8";
const ROW_HEIGHT = "min-h-10";
const OTHERS_HEIGHT = "min-h-9";
const CONTENT_CLASS_NAME = "max-h-[min(20rem,40dvh)] overflow-y-auto overscroll-contain pb-1.5";
/** Enough of a reply to find its first sentence in. */
const SUMMARY_SOURCE = 1_000;

/** Whether this thread waits for a bot that can still answer, as last known while the mail loads. */
export function useThreadWaitsOnBots(threadRef: ScopedThreadRef | null): boolean {
  const requests = useBotRequests(threadRef);
  const loading = useBotMailLoading(threadRef);
  const remembered = useRememberedWaits(threadRef);
  return loading ? remembered > 0 : requests.some(isStillWaiting);
}

export type BotMailWaitingView = Omit<BotMailView, "openPullRequest" | "threadRef">;

const faceState = ({ outcome, task, silentSince }: OpenBotRequest): BouilleState => {
  if (outcome === "answered") return "done";
  if (outcome === "unanswered" || task?.kind === "stopped" || task?.kind === "closed") {
    return "error";
  }
  if (task?.kind === "approval" || task?.kind === "input") return "waiting";
  if (silentSince !== null) return "error";
  return task?.kind === "queued" ? "idle" : "working";
};

/** Who needs the person first, then who went quiet, who still works, and who is done. */
const rank = (request: OpenBotRequest) =>
  request.needsYou !== null
    ? 0
    : request.silentSince !== null
      ? 1
      : isStillWaiting(request)
        ? 2
        : 3;

/**
 * The bots that need the person come first, the one that asked first on top: a question on screen
 * keeps its place when another comes. The others move only when some would be out of sight.
 */
function inOrder(requests: ReadonlyArray<OpenBotRequest>): ReadonlyArray<OpenBotRequest> {
  const many = requests.length > SHOWN_ROWS;
  const place = (request: OpenBotRequest) => (many ? rank(request) : Math.min(rank(request), 1));
  return requests.toSorted(
    (left, right) =>
      place(left) - place(right) ||
      (left.needsYou === null ? 0 : (left.askedAt ?? 0) - (right.askedAt ?? 0)),
  );
}

/** How long a row must have been where it is before a click on it counts. */
const SETTLE_MS = 400;

/** The requests the panel shows: none once no reply can come any more. */
function useWait(threadRef: ScopedThreadRef): ReadonlyArray<OpenBotRequest> {
  const tracked = useBotRequests(threadRef);
  // An archived thread gets no reply: the server keeps them until it is open again.
  const archived = (useQuietThreadShell(threadRef)?.archivedAt ?? null) !== null;
  return archived ? [] : requestsInWait(tracked);
}

/** Says who is waited for and what came, for a screen reader; it outlives the panel to say it is over. */
export function BotMailWaitingStatus({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const requests = useWait(threadRef);
  const { bots } = useBotsOf(threadRef.environmentId);
  const title = useWaitTitle(requests, bots);
  const count = useReplyCount(requests);
  const [waited, setWaited] = useState(false);
  const waits = requests.length > 0;
  if (waits && !waited) setWaited(true);
  return (
    <p role="status" className="sr-only">
      {waits
        ? count === null
          ? title
          : gt`${{ title }}. ${{ count }}`
        : waited
          ? gt`No more replies to wait for`
          : null}
    </p>
  );
}

/**
 * The bots this thread waits for, over the message field: gone once no reply can come any more.
 * `yieldsTo` names what asks the person something right there: the panel then holds on one line.
 */
export function BotMailWaiting(props: {
  readonly threadRef: ScopedThreadRef;
  readonly view: BotMailWaitingView;
  readonly yieldsTo: string | null;
  /** On its own over other cards, instead of joined to the message field. */
  readonly detached?: boolean;
  /** The panel closed around the keyboard focus. */
  readonly onFocusLost: () => void;
}) {
  const { threadRef, yieldsTo, detached = false } = props;
  const arrived = useBotMailArrived(threadRef);
  const requests = useWait(threadRef);
  const loading = useBotMailLoading(threadRef);
  const remembered = useRememberedWaits(threadRef);
  const collapsed = useCollapsedBotWait(threadRef) !== null;
  const waits = requests.length;
  // A question comes with the inbox: its row would grow once that has loaded.
  const questionsLoading = useBotQuestionsLoading(
    threadRef.environmentId,
    requests.some(({ questionId }) => questionId !== null),
  );
  const place = useRememberedWaitHeight(threadRef);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps the browser's storage in step with the server's mail, for the next reload
  useEffect(() => {
    if (arrived) rememberWaits(threadRef, waits);
  }, [arrived, threadRef, waits]);
  const open = yieldsTo === null && !collapsed;
  if (waits > 0 && !(questionsLoading && open && place !== null)) {
    return <WaitPanel {...props} requests={requests} detached={detached} />;
  }
  return waits > 0 || (loading && remembered > 0) ? (
    <WaitPlace waits={remembered} height={place} open={open} detached={detached} />
  ) : null;
}

/** Keeps the panel's place, empty, while the mail that says what it holds is loading. */
function WaitPlace(props: {
  readonly waits: number;
  /** What the rows took on this screen, when known: a question takes more than a line. */
  readonly height: number | null;
  readonly open: boolean;
  readonly detached: boolean;
}) {
  return (
    <ComposerBanner.Attachment
      aria-hidden
      data-bot-wait-place=""
      className={cn("invisible", props.detached && "mb-2")}
    >
      <ComposerBanner.Root detached={props.detached} className="text-sm">
        <div className={HEADER_HEIGHT} />
        {!props.open ? null : props.height !== null ? (
          <div className={CONTENT_CLASS_NAME} style={{ height: props.height }} />
        ) : (
          <div className={CONTENT_CLASS_NAME}>
            {Array.from({ length: Math.min(props.waits, SHOWN_ROWS) }, (_, index) => (
              <div key={index} className={ROW_HEIGHT} />
            ))}
            {props.waits > SHOWN_ROWS ? <div className={OTHERS_HEIGHT} /> : null}
          </div>
        )}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

/** "1 of 3 replies"; null before the first. A notice that a task ended is no reply. */
function useReplyCount(requests: ReadonlyArray<OpenBotRequest>): string | null {
  const gt = useGT();
  const answered = requests.filter(({ outcome }) => outcome === "answered").length;
  const total = requests.length;
  // While one is still waited for, the total is always more than one.
  return answered === 0
    ? null
    : gt`${plural(
        { count: answered },
        {
          one: part`${{ count: answered }} of ${{ total }} replies`,
          other: part`${{ count: answered }} of ${{ total }} replies`,
        },
      )}`;
}

function WaitPanel({
  threadRef,
  requests,
  view,
  yieldsTo,
  detached,
  onFocusLost,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly requests: ReadonlyArray<OpenBotRequest>;
  readonly view: BotMailWaitingView;
  readonly yieldsTo: string | null;
  readonly detached: boolean;
  readonly onFocusLost: () => void;
}) {
  const gt = useGT();
  const { environmentId } = threadRef;
  const { bots } = useBotsOf(environmentId);
  const seen = useCollapsedBotWait(threadRef);
  const openPullRequest = useOpenPrLink(threadRef);
  const [openedDespite, setOpenedDespite] = useState<string | null>(null);
  const [allShown, setAllShown] = useState(false);
  const contentId = useId();

  const asks = requests.flatMap(({ needsYou }) => (needsYou === null ? [] : [needsYou]));
  const collapsedByPerson = seen !== null && asks.every((ask) => seen.includes(ask));
  const open = yieldsTo === null ? !collapsedByPerson : openedDespite === yieldsTo;
  const toggle = () => {
    if (yieldsTo !== null) setOpenedDespite(open ? null : yieldsTo);
    else if (open) collapseBotWait(threadRef, asks);
    else expandBotWait(threadRef);
  };

  const title = useWaitTitle(requests, bots);
  const count = useReplyCount(requests);
  const expected = gt`${plural(
    { count: requests.length },
    {
      one: part`${{ count: requests.length }} reply expected`,
      other: part`${{ count: requests.length }} replies expected`,
    },
  )}`;
  const needsYou = asks.length > 0;
  const silent = requests.some(({ silentSince }) => silentSince !== null);

  const ordered = inOrder(requests);
  const rows = ordered.slice(0, SHOWN_ROWS);
  const others = ordered.slice(SHOWN_ROWS);
  // What stood under the pointer may have just moved: a click then is not for what took its place.
  const settled = useRef({ layout: "", at: Number.NEGATIVE_INFINITY });
  const layout = `${open}:${rows.map(({ message, needsYou, silentSince }) => `${message.id}:${needsYou}:${silentSince !== null}`).join()}`;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- times when the rows moved on the screen, which only a commit tells
  useLayoutEffect(() => {
    settled.current = { layout, at: performance.now() + SETTLE_MS };
  }, [layout]);
  const claimClick = () => {
    if (performance.now() < settled.current.at) return false;
    settled.current.at = performance.now() + SETTLE_MS;
    return true;
  };
  const measure = useStableCallback((content: HTMLDivElement | null) => {
    if (content === null) return;
    return observeResize(content, () => {
      if (content.childElementCount > 0) rememberWaitHeight(threadRef, content.offsetHeight);
    });
  });
  const mailView: BotMailView = { ...view, threadRef, openPullRequest };
  const row = (request: OpenBotRequest) => (
    <WaitRow
      key={request.message.id}
      request={request}
      environmentId={environmentId}
      bot={bots.find((bot) => bot.id === request.message.toBotId)}
      view={mailView}
      claimClick={claimClick}
    />
  );
  // Stable, so its cleanup runs only as the panel goes.
  const keepFocus = useStableCallback((root: HTMLDivElement | null) => {
    if (root === null) return;
    return () => {
      if (root.contains(document.activeElement)) onFocusLost();
    };
  });
  return (
    <ComposerBanner.Attachment
      ref={keepFocus}
      data-bot-wait-panel=""
      className={cn(
        "transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none",
        detached && "mb-2",
      )}
    >
      <ComposerBanner.Root
        detached={detached}
        role="region"
        aria-label={gt`Waiting for bots`}
        className="text-sm"
      >
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={toggle}
          className={cn(
            HEADER_HEIGHT,
            "flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 text-start hover:bg-foreground/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          )}
        >
          {open ? null : (
            <BotFaces
              environmentId={environmentId}
              faces={uniqueBots(
                ordered.map((request) => ({
                  id: request.message.toBotId,
                  faded: !isStillWaiting(request),
                })),
              )}
              bots={bots}
            />
          )}
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              needsYou || silent ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {open || needsYou || silent ? title : (count ?? expected)}
          </span>
          {(open || needsYou || silent) && count !== null ? (
            <span className="shrink-0 text-muted-foreground text-xs tabular-nums">{count}</span>
          ) : null}
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3.5 shrink-0 text-muted-foreground", !open && "rotate-180")}
          />
        </button>
        <div ref={measure} id={contentId} hidden={!open} className={CONTENT_CLASS_NAME}>
          {open ? (
            <>
              <ul>{rows.map(row)}</ul>
              {others.length === 0 ? null : (
                <OtherBots
                  requests={others}
                  bots={bots}
                  environmentId={environmentId}
                  expanded={allShown}
                  onToggle={() => setAllShown(!allShown)}
                />
              )}
              {allShown && others.length > 0 ? <ul>{others.map(row)}</ul> : null}
            </>
          ) : null}
        </div>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

function useWaitTitle(requests: ReadonlyArray<OpenBotRequest>, bots: ReadonlyArray<Bot>): string {
  const gt = useGT();
  const locale = useLocale();
  const ids = (among: ReadonlyArray<OpenBotRequest>): ReadonlyArray<BotId> => [
    ...new Set(among.map(({ message }) => message.toBotId)),
  ];
  const nameList = (among: ReadonlyArray<BotId>) =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(
      among.map((id) => bots.find((bot) => bot.id === id)?.name ?? id),
    );
  const asking = ids(requests.filter(({ needsYou }) => needsYou !== null));
  if (asking.length > 0) {
    return gt`${plural(
      { count: asking.length },
      {
        one: part`${{ names: nameList(asking) }} needs you`,
        other: part`${{ names: nameList(asking) }} need you`,
      },
    )}`;
  }
  const silent = ids(requests.filter(({ silentSince }) => silentSince !== null));
  if (silent.length > 0) {
    return gt`${plural(
      { count: silent.length },
      {
        one: part`${{ names: nameList(silent) }} stopped responding`,
        other: part`${{ names: nameList(silent) }} stopped responding`,
      },
    )}`;
  }
  const waiting = ids(requests.filter(isStillWaiting));
  const some = waiting.length <= NAMED_BOTS;
  if (requests.every(isStillWaiting)) {
    return some
      ? gt`I'm waiting for ${{ names: nameList(waiting) }}`
      : gt`I'm waiting for ${{ count: waiting.length }} bots`;
  }
  return some
    ? gt`I'm still waiting for ${{ names: nameList(waiting) }}`
    : gt`I'm still waiting for ${{ count: waiting.length }} bots`;
}

/** The bots past the first rows, on one line that opens to theirs. */
function OtherBots(props: {
  readonly requests: ReadonlyArray<OpenBotRequest>;
  readonly bots: ReadonlyArray<Bot>;
  readonly environmentId: EnvironmentId;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const waiting = props.requests.filter(isStillWaiting).length;
  const answered = props.requests.filter(({ outcome }) => outcome === "answered").length;
  const label =
    waiting === props.requests.length
      ? gt`${plural(
          { count: waiting },
          {
            one: part`${{ count: waiting }} more reply expected`,
            other: part`${{ count: waiting }} more replies expected`,
          },
        )}`
      : answered === props.requests.length
        ? gt`${plural(
            { count: answered },
            {
              one: part`${{ count: answered }} other bot replied`,
              other: part`${{ count: answered }} other bots replied`,
            },
          )}`
        : gt`${plural(
            { count: props.requests.length },
            {
              one: part`${{ count: props.requests.length }} other request`,
              other: part`${{ count: props.requests.length }} other requests`,
            },
          )}`;
  return (
    <button
      type="button"
      aria-expanded={props.expanded}
      onClick={props.onToggle}
      className={cn(
        OTHERS_HEIGHT,
        "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 text-start text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
      )}
    >
      <BotFaces
        environmentId={props.environmentId}
        faces={uniqueBots(
          props.requests.map((request) => ({ id: request.message.toBotId, faded: false })),
        )}
        bots={props.bots}
      />
      <span className="min-w-0 truncate">{label}</span>
      <ChevronRightIcon
        aria-hidden
        className={cn("size-3.5 shrink-0", props.expanded && "rotate-90")}
      />
    </button>
  );
}

const ROW_CLASS_NAME = cn(
  ROW_HEIGHT,
  "flex w-full items-center gap-3 rounded-lg px-2 py-1 text-start",
);
const NAME_CLASS_NAME = "max-w-[30%] shrink-0 truncate font-medium";

function WaitRow({
  request,
  environmentId,
  bot,
  view,
  claimClick,
}: {
  readonly request: OpenBotRequest;
  readonly environmentId: EnvironmentId;
  readonly bot: Bot | undefined;
  readonly view: BotMailView;
  readonly claimClick: () => boolean;
}) {
  const gt = useGT();
  const contentId = useId();
  const [read, setRead] = useState(false);
  const { message, reply, outcome } = request;
  const name = bot?.name ?? message.toBotId;
  const text = useRowText(request, environmentId);
  const question = useBotQuestion(environmentId, request.questionId);
  const mayAnswer = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  // Its bot asks in its own task, and one that stopped left its work there.
  const taskId =
    request.needsYou !== null || (reply === null && !isStillWaiting(request))
      ? message.toThreadId
      : null;
  const face =
    bot === undefined ? null : (
      <BotFace environmentId={environmentId} bot={bot} size={26} state={faceState(request)} />
    );
  const link =
    taskId === null ? null : (
      <InlineButton
        tone="muted"
        className="shrink-0"
        onClick={() => view.onOpenThread(taskId, environmentId)}
      >
        {gt`Open ${{ name }}'s task`}
      </InlineButton>
    );
  if (question !== null && question.threadId === message.toThreadId) {
    return (
      <li className="grid grid-cols-[auto_fit-content(30%)_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-2 py-1.5">
        {face}
        <span className="col-start-2 truncate pt-1 font-medium">{name}</span>
        <BotQuestion
          key={question.requestId}
          item={question}
          threadRef={scopeThreadRef(environmentId, question.threadId)}
          name={name}
          cwd={view.markdownCwd}
          mayAnswer={mayAnswer}
          claimClick={claimClick}
          link={link}
        />
      </li>
    );
  }
  if (request.silentSince !== null) {
    return (
      <SilentRow
        message={message}
        silentSince={request.silentSince}
        environmentId={environmentId}
        name={name}
        face={face}
        claimClick={claimClick}
      />
    );
  }
  const line = (
    <>
      {face}
      <span className={NAME_CLASS_NAME}>{name}</span>
      <span
        dir="auto"
        className={cn(
          "min-w-0 flex-1 truncate",
          outcome === "answered" ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {text}
      </span>
    </>
  );
  return (
    <li>
      {reply === null ? (
        <div className={ROW_CLASS_NAME}>
          {line}
          {link}
        </div>
      ) : (
        <>
          <button
            type="button"
            aria-expanded={read}
            aria-controls={contentId}
            onClick={() => setRead(!read)}
            className={cn(
              ROW_CLASS_NAME,
              "cursor-pointer hover:bg-foreground/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
            )}
          >
            {line}
            <ChevronRightIcon
              aria-hidden
              className={cn("size-3.5 shrink-0 text-muted-foreground", read && "rotate-90")}
            />
          </button>
          <div id={contentId} hidden={!read} className="flex flex-col gap-2 ps-12 pe-2 pb-2">
            {read ? <BotMailBody message={reply} senderName={name} view={view} /> : null}
          </div>
        </>
      )}
    </li>
  );
}

const isSilentTaskError = Schema.is(BotSilentTaskError);

/** Minutes since the last sign of life; the clocks of the server and the screen may differ. */
function useSilentMinutes(silentSince: string): number {
  const now = useNowMinute();
  return Math.max(
    BOT_SILENT_AFTER_MINUTES,
    Math.floor((Date.parse(now) - Date.parse(silentSince)) / 60_000),
  );
}

/** A bot that gives no news: wake it, or go on without it. */
function SilentRow(props: {
  readonly message: BotMessage;
  readonly silentSince: string;
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly face: ReactNode;
  readonly claimClick: () => boolean;
}) {
  const { message, silentSince, environmentId, name } = props;
  const gt = useGT();
  const m = useMessages();
  const minutes = useSilentMinutes(silentSince);
  const command = botMailEnvironment.handleSilentTask;
  const mayAct = useAtomValue(command.permissionAtom(environmentId));
  const handle = useAtomCommand(command, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const act = async (input: BotSilentTaskInput, done: string) => {
    if (inFlight.current || !props.claimClick()) return;
    inFlight.current = true;
    setBusy(true);
    const result = await handle({ environmentId, input });
    inFlight.current = false;
    setBusy(false);
    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: done });
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    const refused = isSilentTaskError(error) ? error.reason : null;
    if (refused === "answered") {
      toastManager.add({ type: "info", title: gt`${{ name }} no longer has to reply` });
    } else if (refused === "not-silent") {
      toastManager.add({ type: "info", title: gt`${{ name }} has given news since` });
    } else {
      toastManager.add({
        type: "error",
        title:
          input.action === "relaunch" ? gt`${{ name }} was not relaunched` : gt`Nothing was sent`,
        description: thrownErrorMessage(error, m),
      });
    }
  };
  const goOnHint = gt`${{ name }} is not stopped: a late reply will still arrive here`;

  return (
    <li className={cn(ROW_CLASS_NAME, "@max-[560px]:flex-wrap @max-[560px]:gap-y-1")}>
      {props.face}
      <span className={NAME_CLASS_NAME}>{name}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground tabular-nums">
        {gt`${plural(
          { count: minutes },
          {
            one: part`No news for ${{ count: minutes }} min`,
            other: part`No news for ${{ count: minutes }} min`,
          },
        )}`}
      </span>
      {mayAct ? (
        <span className="flex shrink-0 items-center gap-1.5 @max-[560px]:w-full @max-[560px]:ps-9.5">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void act(
                { action: "relaunch", messageId: message.id, silentSince },
                gt`${{ name }} was relaunched`,
              )
            }
          >
            {gt({ context: "verb, wakes a bot that stopped responding" })`Relaunch`}
          </Button>
          <Button
            size="sm"
            variant="ghost-muted"
            title={goOnHint}
            disabled={busy}
            onClick={() =>
              void act(
                {
                  action: "continue-without",
                  messageId: message.id,
                  silentSince,
                  text: gt`Continue without ${{ name }}`,
                },
                goOnHint,
              )
            }
          >
            {gt`Continue without`}
          </Button>
        </span>
      ) : null}
    </li>
  );
}

function useRowText(request: OpenBotRequest, environmentId: EnvironmentId): string {
  const gt = useGT();
  const { message, reply, outcome, task } = request;
  const works = task?.kind === "working" || task?.kind === "ending";
  // Only a bot at work tells what it does: its newest message changes with each step.
  const latest = useThreadShell(
    works && message.toThreadId !== null ? scopeThreadRef(environmentId, message.toThreadId) : null,
  )?.source.latestVisibleMessage;
  if (outcome === "answered") {
    return liveThoughtLine(reply?.body.slice(0, SUMMARY_SOURCE) ?? "") || gt`Replied`;
  }
  if (outcome === "unanswered" || task?.kind === "stopped") return gt`Stopped before replying`;
  switch (task?.kind) {
    case "closed":
      return gt`This task was closed before a reply`;
    case "approval":
      return gt`Waits for your approval`;
    case "input":
      return gt`Asks you a question`;
    case "queued":
      return gt`Starts soon: ${{ subject: message.subject }}`;
    default:
      return (latest?.role === "assistant" && liveThoughtLine(latest.text)) || message.subject;
  }
}
