import { Link, useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { ResponseContextRecord, ScopedThreadRef } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

import {
  assistantCitationNavigation,
  assistantCitationRoute,
} from "~/lib/assistantCitationNavigation";
import { cn } from "~/lib/utils";
import { useBotsOf } from "~/state/bots";
import { useQuietThreadShell } from "~/state/entities";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { textDirection } from "~/textDirection";
import { useMessageHeld } from "./citationProcedure";

type QuotePlace = "here" | "elsewhere" | "gone";

/** Where the quoted message is, seen from the thread that quotes it. */
function useQuotePlace(
  { citation }: ResponseContextRecord,
  threadRef: ScopedThreadRef | null,
  sourceKnown: boolean,
): QuotePlace {
  const ownThread =
    threadRef !== null &&
    citation.environmentId === threadRef.environmentId &&
    citation.threadId === threadRef.threadId;
  // A copied thread holds its own copy of the message, under the same id.
  const held = useMessageHeld(threadRef, citation.messageId);
  // The list of threads is partial, so only the server can say that one was deleted.
  const lookup = useEnvironmentQuery(
    ownThread || held === true || sourceKnown || threadRef === null
      ? null
      : orchestrationEnvironment.threadLinkMetadata({
          environmentId: citation.environmentId,
          input: { threadIds: [citation.threadId] },
        }),
  );
  if (held === true) return "here";
  if (ownThread) return held === false ? "gone" : "here";
  const deleted =
    lookup.isSuccess && lookup.data !== null && lookup.data[citation.threadId] === undefined;
  return deleted ? "gone" : "elsewhere";
}

/**
 * The message a reply answers: who wrote it and how it starts. A click goes to it. The words are
 * the reply's own copy, so they stay when the message is gone; it then says so and links nowhere.
 */
export function MessageQuote({
  record,
  threadRef,
  copyMarkdown,
  className,
}: {
  record: ResponseContextRecord;
  /** The thread that quotes it; null in a linked thread, whose messages this client cannot open. */
  threadRef: ScopedThreadRef | null;
  copyMarkdown?: string;
  className?: string;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { citation } = record;
  const source = useQuietThreadShell(scopeThreadRef(citation.environmentId, citation.threadId));
  const threadShell = useQuietThreadShell(threadRef);
  const place = useQuotePlace(record, threadRef, source !== null);
  const botId = record.role === "user" ? null : (source?.source.botId ?? null);
  const { bots, loaded } = useBotsOf(botId === null ? null : citation.environmentId);
  const author =
    record.role === "user"
      ? gt({ context: "author of the user's own message" })`You`
      : botId === null
        ? "Yunoo"
        : // The line keeps its height while the bot's name is on its way.
          (bots.find((bot) => bot.id === botId)?.name ?? (loaded ? "Yunoo" : "\u00a0"));
  const subagents = record.subagents?.map((subagent) => subagent.title).join(", ");

  const body: ReactNode = (
    <>
      <span className="flex min-w-0 gap-1.5 text-xs">
        <span className="max-w-full shrink-0 truncate font-medium text-foreground/80" dir="auto">
          {author}
        </span>
        {place === "here" && !subagents ? null : (
          <span className="min-w-0 truncate" dir="auto">
            {place === "gone" ? (
              <T>This message is no longer here</T>
            ) : place === "elsewhere" ? (
              <T>From another conversation</T>
            ) : (
              subagents
            )}
          </span>
        )}
      </span>
      <span className="block truncate text-xs" dir={textDirection(citation.text)}>
        {citation.text.replace(/\s+/g, " ")}
      </span>
    </>
  );
  const quoteClassName = cn(
    "block min-w-0 border-s-2 border-foreground/25 ps-2.5 text-start text-muted-foreground!",
    className,
  );
  if (place === "gone" || threadRef === null) {
    return (
      <span data-markdown-copy={copyMarkdown} data-thread-find-ignore className={quoteClassName}>
        {body}
      </span>
    );
  }
  const target =
    place === "here"
      ? ([{ ...citation, ...threadRef }, threadShell] as const)
      : ([citation, source] as const);
  return (
    <Link
      {...assistantCitationRoute(...target)}
      data-markdown-copy={copyMarkdown}
      // The message is findable where it stands; here it is cut short.
      data-thread-find-ignore
      aria-label={gt`Go to the message this replies to: ${{ label: record.label }}`}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        void navigate(assistantCitationNavigation(...target));
      }}
      // The message's markdown styles colour and underline links; a quote is neither.
      className={cn(
        quoteClassName,
        "rounded-e-md no-underline! hover:border-foreground/50 hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-ring",
      )}
    >
      {body}
    </Link>
  );
}
