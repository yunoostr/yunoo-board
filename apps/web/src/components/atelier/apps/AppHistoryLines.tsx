import type { AppHistoryCall, Bot, EnvironmentId } from "@yunoo/contracts";
import { part, plural, T, useGT, useLocale, Var } from "gt-react";
import type { ReactNode } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { formatShortTimestamp, resolveHour12 } from "~/timestampFormat";
import { StillBotAvatar } from "../../bots/BotAvatar";
import { AppLogo } from "./AppLogo";
import { byDay, callAct, type CallAct, daysAgo } from "./appHistory.logic";
import type { AtelierApp } from "./atelierApps.logic";

type NamedApp = Pick<AtelierApp, "slug" | "name" | "darkLogo">;

/** What the bot did, or tried to do when it did not go through. */
function Sentence(props: {
  readonly act: CallAct;
  readonly done: boolean;
  readonly bot: string;
  /** The words of the search, the name of what was made, the channel, or the action. */
  readonly text: string;
}): ReactNode {
  const { act, done, text } = props;
  const bot = <span className="font-semibold">{props.bot}</span>;
  switch (act) {
    case "search":
      return done ? (
        <T>
          <Var>{bot}</Var> searched for “<Var>{text}</Var>”
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to search for “<Var>{text}</Var>”
        </T>
      );
    case "channel":
      return done ? (
        <T>
          <Var>{bot}</Var> wrote in <Var>{text}</Var>
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to write in <Var>{text}</Var>
        </T>
      );
    case "made":
      return done ? (
        <T>
          <Var>{bot}</Var> created “<Var>{text}</Var>”
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to create “<Var>{text}</Var>”
        </T>
      );
    case "messages":
      return done ? (
        <T>
          <Var>{bot}</Var> read messages
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to read messages
        </T>
      );
    case "files":
      return done ? (
        <T>
          <Var>{bot}</Var> looked at files or pages
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to look at files or pages
        </T>
      );
    case "events":
      return done ? (
        <T>
          <Var>{bot}</Var> looked at a calendar
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to look at a calendar
        </T>
      );
    case "contacts":
      return done ? (
        <T>
          <Var>{bot}</Var> looked up contacts or companies
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to look up contacts or companies
        </T>
      );
    case "tasks":
      return done ? (
        <T>
          <Var>{bot}</Var> looked at tasks or projects
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to look at tasks or projects
        </T>
      );
    case "send":
      return done ? (
        <T>
          <Var>{bot}</Var> sent or published a message
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to send or publish a message
        </T>
      );
    case "draft":
      return done ? (
        <T>
          <Var>{bot}</Var> prepared a draft
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to prepare a draft
        </T>
      );
    case "create":
      return done ? (
        <T>
          <Var>{bot}</Var> added something: <Var>{text}</Var>
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to add something: <Var>{text}</Var>
        </T>
      );
    case "change":
      return done ? (
        <T>
          <Var>{bot}</Var> changed something: <Var>{text}</Var>
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to change something: <Var>{text}</Var>
        </T>
      );
    case "delete":
      return done ? (
        <T>
          <Var>{bot}</Var> deleted something: <Var>{text}</Var>
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to delete something: <Var>{text}</Var>
        </T>
      );
    case "tool":
      return done ? (
        <T>
          <Var>{bot}</Var> used “<Var>{text}</Var>”
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to use “<Var>{text}</Var>”
        </T>
      );
    case "unknown":
      return done ? (
        <T>
          <Var>{bot}</Var> used an app
        </T>
      ) : (
        <T>
          <Var>{bot}</Var> tried to use an app
        </T>
      );
  }
}

/** Why a call did not go through, or what nobody can say about it; null when it did. */
function useOutcome() {
  const gt = useGT();
  return (call: AppHistoryCall): string | null => {
    const { name } = call.bot;
    switch (call.result) {
      case "ok":
        return null;
      case "pending":
        return gt`No answer from the app yet.`;
      case "failed":
        return call.tool?.kind === "read"
          ? gt`It did not work.`
          : gt`It did not work, but the app may have done it all the same.`;
      case "unsure":
        return gt`Cut short: the app may have received it.`;
      case "refused":
        switch (call.reason) {
          case "no-access":
            return gt`Refused: ${{ name }} does not have this account.`;
          case "not-connected":
            return gt`Refused: the app was no longer connected.`;
          case "read-only":
            return gt`Refused: ${{ name }} only has Read.`;
          case "unknown-tool":
            return gt`Refused: the app has no such action.`;
          case "asked":
            return gt`Not sent: it was waiting for your answer.`;
          case "not-approved":
            return gt`Not sent: nobody allowed it.`;
          case "too-long":
            return gt`Refused: too long for you to read it before allowing it.`;
          case "changed":
            return gt`Refused: something had changed before it was sent.`;
          case "stopped":
            return gt`Not sent: the bot was stopped first.`;
          case "cut":
            return gt`Refused: your apps were cut.`;
          case "off":
            return gt`Refused: apps were turned off on this computer.`;
          case "unknown-origin":
            return gt`Refused: Yunoo could not tell who was asking.`;
          case "unavailable":
            return gt`Not sent: Composio or Yunoo had a problem.`;
          case "paused":
            return gt`Not sent: your Composio plan had no calls left.`;
          case "busy":
            return gt`Not sent: Composio was getting too many calls at once.`;
          case "app-refused":
            return gt`Refused by Composio for this account.`;
          default:
            return gt`Refused.`;
        }
    }
  };
}

function Line(props: {
  readonly environmentId: EnvironmentId;
  readonly call: AppHistoryCall;
  readonly bot: Bot | undefined;
  /** Null when the call named no account, and where every line is about the same app. */
  readonly app: NamedApp | null;
  readonly logos: string | null;
  readonly time: ReactNode;
}) {
  const gt = useGT();
  const outcome = useOutcome()(props.call);
  const { app, bot, call } = props;
  const count = call.times;
  return (
    <li className="flex items-start gap-3 border-b py-3 text-sm leading-6">
      {props.time}
      {bot === undefined ? (
        <span aria-hidden className="size-6 shrink-0 rounded-full border border-dashed" />
      ) : (
        <StillBotAvatar environmentId={props.environmentId} bot={bot} size={24} />
      )}
      <p className="min-w-0 flex-1 wrap-anywhere">
        <Sentence
          act={callAct(call)}
          done={call.result === "ok"}
          bot={call.bot.name}
          text={call.label?.text ?? call.tool?.title ?? ""}
        />
        {call.askedBy === undefined ? null : (
          <span className="text-muted-foreground">
            {" · "}
            {gt`asked by ${{ name: call.askedBy.name }}`}
          </span>
        )}
        {count < 2 ? null : (
          <span className="text-muted-foreground">
            {" · "}
            {gt`${plural(
              { count },
              { one: part`${{ count }} time`, other: part`${{ count }} times` },
            )}`}
          </span>
        )}
        {outcome === null ? null : (
          <>
            <span className="text-muted-foreground">{" · "}</span>
            <span className={call.result === "pending" ? undefined : "text-warning-foreground"}>
              {outcome}
            </span>
          </>
        )}
      </p>
      {app === null ? null : (
        <span className="flex shrink-0 items-center gap-2.5 text-muted-foreground sm:w-36">
          <span className="flex size-6 shrink-0 items-center justify-center">
            <span className="shrink-0 scale-[0.6]">
              <AppLogo app={app} logos={props.logos} />
            </span>
          </span>
          <span className="truncate max-sm:sr-only">{app.name}</span>
        </span>
      )}
    </li>
  );
}

/** The lines of the history, day by day, as the server sends them: the latest first. */
export function AppHistoryLines(props: {
  readonly environmentId: EnvironmentId;
  readonly calls: ReadonlyArray<AppHistoryCall>;
  readonly bots: ReadonlyArray<Bot>;
  /** Left out where every line is about the same app. */
  readonly apps?: ReadonlyMap<string, NamedApp>;
  readonly logos: string | null;
  readonly heading: "h2" | "h3";
}) {
  const gt = useGT();
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const { apps } = props;
  const byId = new Map(props.bots.map((bot) => [bot.id, bot]));
  const Heading = props.heading;
  const dayName = (start: number) => {
    const ago = daysAgo(start, now);
    return ago <= 0
      ? gt({ context: "a day, above a list" })`Today`
      : ago === 1
        ? gt({ context: "the day before today, in a list" })`Yesterday`
        : new Date(start).toLocaleDateString(locale, {
            weekday: "long",
            day: "numeric",
            month: "long",
          });
  };
  return (
    <div className="flex flex-col gap-8 [&>section:last-child_li:last-child]:border-b-0">
      {byDay(props.calls).map((day) => (
        <section key={day.start}>
          <Heading className="text-sm text-muted-foreground first-letter:uppercase">
            {dayName(day.start)}
          </Heading>
          <ul>
            {day.calls.map((call) => (
              <Line
                key={call.id}
                environmentId={props.environmentId}
                call={call}
                bot={byId.get(call.bot.id)}
                app={
                  apps === undefined || call.app === null
                    ? null
                    : (apps.get(call.app) ?? { slug: call.app, name: call.app, darkLogo: false })
                }
                logos={props.logos}
                time={
                  <time
                    dateTime={call.at}
                    className={cn(
                      "shrink-0 text-muted-foreground tabular-nums",
                      resolveHour12(timestampFormat) ? "w-16" : "w-10",
                    )}
                  >
                    {formatShortTimestamp(call.at, timestampFormat)}
                  </time>
                }
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
