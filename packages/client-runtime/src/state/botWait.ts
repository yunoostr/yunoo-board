import {
  BOT_SILENT_AFTER_MINUTES,
  type Bot,
  type BotId,
  BotSilentTaskError,
  type BotSilentTaskInput,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { type M, mFallback, msg, part, plural } from "gt-i18n";

import { thrownErrorMessage } from "../errors/translatable.ts";
import { formatConjunctionList } from "../listFormat.ts";
import { liveThoughtLine } from "../work-log/presentation.ts";
import type { OpenBotRequest } from "./botRequestAtoms.ts";
import { isStillWaiting } from "./botRequests.ts";
import { squashAtomCommandFailure } from "./runtime.ts";

// The panel over the message field that says which bots a thread waits for: its order, what it
// says and when a tap counts, the same on every client.

/** The rows shown before "other bots". */
export const SHOWN_WAIT_ROWS = 4;
const NAMED_BOTS = 3;
/** Enough of a reply to find its first sentence in. */
const SUMMARY_SOURCE = 1_000;

/** How the face of a request's bot looks. */
export function botRequestFace({ outcome, task, silentSince }: OpenBotRequest) {
  if (outcome === "answered") return "done";
  if (outcome === "unanswered" || task?.kind === "stopped" || task?.kind === "closed") {
    return "error";
  }
  if (task?.kind === "approval" || task?.kind === "input") return "waiting";
  if (silentSince !== null) return "error";
  return task?.kind === "queued" ? "idle" : "working";
}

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
export function botWaitInOrder(
  requests: ReadonlyArray<OpenBotRequest>,
): ReadonlyArray<OpenBotRequest> {
  const many = requests.length > SHOWN_WAIT_ROWS;
  const place = (request: OpenBotRequest) => (many ? rank(request) : Math.min(rank(request), 1));
  return [...requests].sort(
    (left, right) =>
      place(left) - place(right) ||
      (left.needsYou === null ? 0 : (left.askedAt ?? 0) - (right.askedAt ?? 0)),
  );
}

/** What the bots ask the person now. */
export const botWaitAsks = (requests: ReadonlyArray<OpenBotRequest>): ReadonlyArray<string> =>
  requests.flatMap(({ needsYou }) => (needsYou === null ? [] : [needsYou]));

/** What the rows on screen are, and where: it changes when what stands under a finger may have moved. */
export const botWaitLayout = (open: boolean, rows: ReadonlyArray<OpenBotRequest>) =>
  `${open}:${rows.map(({ message, needsYou, silentSince }) => `${message.id}:${needsYou}:${silentSince !== null}`).join()}`;

/** How long a row must have been where it is before a press on it counts. */
const SETTLE_MS = 400;

/** Refuses a press made for what stood there a moment ago, and the second press of a pair. */
export function makePressGuard() {
  let from = Number.NEGATIVE_INFINITY;
  let shown: string | null = null;
  const settle = () => {
    from = performance.now() + SETTLE_MS;
  };
  return {
    /** Told on each commit what is on screen, from `botWaitLayout`. */
    show: (layout: string) => {
      if (layout === shown) return;
      shown = layout;
      settle();
    },
    /** Whether this press counts; one that does holds off the next. */
    claim: () => {
      if (performance.now() < from) return false;
      settle();
      return true;
    },
  };
}

const botIds = (requests: ReadonlyArray<OpenBotRequest>): ReadonlyArray<BotId> => [
  ...new Set(requests.map(({ message }) => message.toBotId)),
];

/** "Marin needs you", "I'm waiting for Félix and Nour": the one line that sums the wait up. */
export function botWaitTitle(
  requests: ReadonlyArray<OpenBotRequest>,
  bots: ReadonlyArray<Pick<Bot, "id" | "name">>,
  locale: string,
  resolve: M = mFallback,
): string {
  const nameList = (ids: ReadonlyArray<BotId>) =>
    formatConjunctionList(
      ids.map((id) => bots.find((bot) => bot.id === id)?.name ?? id),
      locale,
      resolve,
    );
  const asking = botIds(requests.filter(({ needsYou }) => needsYou !== null));
  if (asking.length > 0) {
    return resolve(
      msg`${plural(
        { count: asking.length },
        {
          one: part`${{ names: nameList(asking) }} needs you`,
          other: part`${{ names: nameList(asking) }} need you`,
        },
      )}`,
    );
  }
  const silent = botIds(requests.filter(({ silentSince }) => silentSince !== null));
  if (silent.length > 0) {
    return resolve(
      msg`${plural(
        { count: silent.length },
        {
          one: part`${{ names: nameList(silent) }} stopped responding`,
          other: part`${{ names: nameList(silent) }} stopped responding`,
        },
      )}`,
    );
  }
  const waiting = botIds(requests.filter(isStillWaiting));
  const some = waiting.length <= NAMED_BOTS;
  if (requests.every(isStillWaiting)) {
    return resolve(
      some
        ? msg`I'm waiting for ${{ names: nameList(waiting) }}`
        : msg`I'm waiting for ${{ count: waiting.length }} bots`,
    );
  }
  return resolve(
    some
      ? msg`I'm still waiting for ${{ names: nameList(waiting) }}`
      : msg`I'm still waiting for ${{ count: waiting.length }} bots`,
  );
}

/** "1 of 3 replies"; null before the first. A notice that a task ended is no reply. */
export function botReplyCount(
  requests: ReadonlyArray<OpenBotRequest>,
  resolve: M = mFallback,
): string | null {
  const answered = requests.filter(({ outcome }) => outcome === "answered").length;
  const total = requests.length;
  // While one is still waited for, the total is always more than one.
  return answered === 0
    ? null
    : resolve(
        msg`${plural(
          { count: answered },
          {
            one: part`${{ count: answered }} of ${{ total }} replies`,
            other: part`${{ count: answered }} of ${{ total }} replies`,
          },
        )}`,
      );
}

/** What the collapsed panel says of the wait: who needs the person, else how many replies came. */
export function botWaitLine(
  requests: ReadonlyArray<OpenBotRequest>,
  title: string,
  resolve: M = mFallback,
): { readonly text: string; readonly count: string | null; readonly urgent: boolean } {
  const count = botReplyCount(requests, resolve);
  const urgent = requests.some(
    ({ needsYou, silentSince }) => needsYou !== null || silentSince !== null,
  );
  if (urgent) return { text: title, count, urgent };
  const expected = resolve(
    msg`${plural(
      { count: requests.length },
      {
        one: part`${{ count: requests.length }} reply expected`,
        other: part`${{ count: requests.length }} replies expected`,
      },
    )}`,
  );
  return { text: count ?? expected, count: null, urgent };
}

/** What the line for the bots past the first rows says. */
export function otherBotsLabel(
  requests: ReadonlyArray<OpenBotRequest>,
  resolve: M = mFallback,
): string {
  const waiting = requests.filter(isStillWaiting).length;
  const answered = requests.filter(({ outcome }) => outcome === "answered").length;
  if (waiting === requests.length) {
    return resolve(
      msg`${plural(
        { count: waiting },
        {
          one: part`${{ count: waiting }} more reply expected`,
          other: part`${{ count: waiting }} more replies expected`,
        },
      )}`,
    );
  }
  if (answered === requests.length) {
    return resolve(
      msg`${plural(
        { count: answered },
        {
          one: part`${{ count: answered }} other bot replied`,
          other: part`${{ count: answered }} other bots replied`,
        },
      )}`,
    );
  }
  return resolve(
    msg`${plural(
      { count: requests.length },
      {
        one: part`${{ count: requests.length }} other request`,
        other: part`${{ count: requests.length }} other requests`,
      },
    )}`,
  );
}

/** Whether the row tells what its bot does: only one at work does, and it changes with each step. */
export const showsBotSteps = ({ task }: OpenBotRequest) =>
  task?.kind === "working" || task?.kind === "ending";

/** What a request's row says; `latest` is the newest message of its task, while its bot is at work. */
export function botRequestText(
  { message, reply, outcome, task }: OpenBotRequest,
  latest: { readonly role: string; readonly text: string } | null | undefined,
  resolve: M = mFallback,
): string {
  if (outcome === "answered") {
    const said = liveThoughtLine(reply?.body.slice(0, SUMMARY_SOURCE) ?? "");
    if (reply?.fromOwner === true) {
      return resolve(said === "" ? msg("You answered") : msg`You answered: ${{ text: said }}`);
    }
    return said || resolve(msg("Replied"));
  }
  if (outcome === "unanswered" || task?.kind === "stopped") {
    return resolve(msg("Stopped before replying"));
  }
  switch (task?.kind) {
    case "closed":
      return resolve(msg("This task was closed before a reply"));
    case "approval":
      return resolve(msg("Waits for your approval"));
    case "input":
      return resolve(msg("Asks you a question"));
    case "queued":
      return resolve(msg`Starts soon: ${{ subject: message.subject }}`);
    default:
      return (latest?.role === "assistant" && liveThoughtLine(latest.text)) || message.subject;
  }
}

/** "No news for 12 min", counted from the last sign of life; server and screen clocks may differ. */
export function botSilenceText(silentSince: string, now: number, resolve: M = mFallback): string {
  const minutes = Math.max(
    BOT_SILENT_AFTER_MINUTES,
    Math.floor((now - Date.parse(silentSince)) / 60_000),
  );
  return resolve(
    msg`${plural(
      { count: minutes },
      {
        one: part`No news for ${{ count: minutes }} min`,
        other: part`No news for ${{ count: minutes }} min`,
      },
    )}`,
  );
}

const isSilentTaskError = Schema.is(BotSilentTaskError);

/** What to say when a silent bot could not be relaunched or gone on without. */
export function silentTaskFailure(
  failure: Parameters<typeof squashAtomCommandFailure>[0],
  action: BotSilentTaskInput["action"],
  name: string,
  resolve: M = mFallback,
): { readonly type: "info" | "error"; readonly title: string; readonly description?: string } {
  const error = squashAtomCommandFailure(failure);
  const refused = isSilentTaskError(error) ? error.reason : null;
  if (refused === "answered") {
    return { type: "info", title: resolve(msg`${{ name }} no longer has to reply`) };
  }
  if (refused === "not-silent") {
    return { type: "info", title: resolve(msg`${{ name }} has given news since`) };
  }
  const description = thrownErrorMessage(error, resolve);
  return {
    type: "error",
    title: resolve(
      action === "relaunch" ? msg`${{ name }} was not relaunched` : msg("Nothing was sent"),
    ),
    ...(description === null ? {} : { description }),
  };
}
