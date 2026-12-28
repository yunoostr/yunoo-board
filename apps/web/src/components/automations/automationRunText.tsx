import {
  AUTOMATION_TRIGGER_ID,
  type AutomationEvent,
  type AutomationHistoryRun,
  type AutomationRunDid,
  type EnvironmentId,
  type WorkflowStepFailure,
} from "@yunoo/contracts";
import type * as Schema from "effect/Schema";
import {
  workflowMisfitText,
  workflowPauseNote,
  workflowWaitsFor,
} from "@yunoo/client-runtime/workflows";
import { part, plural, useGT, useLocale, useMessages } from "gt-react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings } from "~/hooks/useSettings";
import { useBotsOf } from "~/state/bots";
import { useProjects } from "~/state/entities";
import { formatShortTimestamp } from "~/timestampFormat";
import { daysAgo, waitsForPerson } from "./automationRun.logic";
import { servicePresentation, sourceName } from "./automationStepText";
import { useWithheldText } from "./withheldText";

/** A moment starts in lower case, to end a sentence; on its own, its block says so. */
export const PHRASE = "first-letter:uppercase";

/** A phrase that opens a line takes a capital; a name it starts with stays as it is written. */
export function useOpening() {
  const locale = useLocale();
  return (text: string, ...names: ReadonlyArray<string | undefined>) =>
    names.some((name) => name !== undefined && name !== "" && text.startsWith(name))
      ? text
      : text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}

/** When something of a run happened, as people say it. */
export function useMoments() {
  const gt = useGT();
  const locale = useLocale();
  const format = useClientSettings((settings) => settings.timestampFormat);
  const now = Date.parse(`${useNowMinute()}Z`);
  const time = (iso: string) => formatShortTimestamp(iso, format);
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      ...(new Date(iso).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
    }).format(new Date(iso));
  return {
    time,
    /** "today", "yesterday", "Monday, December 21". */
    day: (iso: string) => {
      const ago = daysAgo(iso, now);
      return ago === 0 ? gt`today` : ago === 1 ? gt`yesterday` : date(iso);
    },
    /** "today at 14:02". */
    moment: (iso: string) => {
      const ago = daysAgo(iso, now);
      const at = time(iso);
      return ago === 0
        ? gt`today at ${{ time: at }}`
        : ago === 1
          ? gt`yesterday at ${{ time: at }}`
          : gt`${{ day: date(iso) }} at ${{ time: at }}`;
    },
  };
}

/** Why a step could not be done: in a few words, then as a sentence that says what it means. */
export function useFailureText() {
  const gt = useGT();
  const withheld = useWithheldText();
  const m = useMessages();
  const serviceOf = (failure: WorkflowStepFailure | undefined) =>
    servicePresentation(failure?.service ?? "").providerName || gt`the service`;
  const shortly = (failure: WorkflowStepFailure | undefined): string | null => {
    const service = serviceOf(failure);
    const name = withheld(failure?.name ?? "…");
    switch (failure?.code) {
      case "disconnected":
        return gt`${{ service }} to reconnect`;
      case "missingTool":
        return gt`the tool for ${{ service }} is not installed`;
      case "unavailable":
        return gt`${{ service }} is not answering`;
      case "waiting":
        return gt`${{ service }} asks to wait`;
      case "notConnected":
        return gt`no app connected to the project`;
      case "missingProject":
        return gt`the project no longer exists`;
      case "missingItem":
        return gt`the issue or the pull request was not found`;
      case "missingState":
        return gt`the state “${{ state: name }}” no longer exists`;
      case "missingWorkflow":
        return gt`the workflow “${{ workflow: name }}” was not found`;
      case "badPayload":
        return gt`the workflow “${{ workflow: name }}” does not take what it is given`;
      case "readOnly":
        return gt`${{ service }} lets this account read only`;
      case "notANumber":
        return gt`“${{ text: name }}” is not a number`;
      case "notApproved":
        return gt`merge not approved`;
      case "newCommits":
        return gt`new commits since the approval`;
      case "refused":
        return gt`${{ service }} refused the step`;
      case "unverified":
        return gt`to check in ${{ service }} before resuming`;
      case "unsupported":
        return gt`needs a newer version of Yunoo`;
      case "maybeStarted":
        return gt`the bot may already be at work on ${{ machine: name }}`;
      case "agentCut":
        return gt`${{ machine: name }} restarted while the bot was at work`;
      case "agentMachineOff":
        return gt`${{ machine: name }} has been out of reach for days`;
      case "agentThreadGone":
        return gt`the bot’s thread is no longer on ${{ machine: name }}`;
      case "agentThreadMoved":
        return gt`the bot’s thread on ${{ machine: name }} went on without this run`;
      case "mayStillWork":
        return gt`the bot may still be at work on ${{ machine: name }}`;
      default:
        return null;
    }
  };
  const sentence = (failure: WorkflowStepFailure | undefined): string | null => {
    const service = serviceOf(failure);
    const name = withheld(failure?.name ?? "…");
    switch (failure?.code) {
      case "disconnected":
        return gt`${{ service }} turned the step down: its account is no longer connected.`;
      case "missingTool":
        return gt`The tool Yunoo reads ${{ service }} with is not installed on this computer.`;
      case "unavailable":
        return gt`${{ service }} did not answer.`;
      case "waiting":
        return gt`${{ service }} received too many requests and asks to wait.`;
      case "notConnected":
        return gt`The project of this step has no app connected for its issues or its pull requests.`;
      case "missingProject":
        return gt`The project of this step is no longer in Yunoo.`;
      case "missingItem":
        return gt`The issue or the pull request was not found: it was deleted, or the account can no longer see it.`;
      case "missingState":
        return gt`The step moves the issue to “${{ state: name }}”, and ${{ service }} no longer has this state.`;
      case "missingWorkflow":
        return gt`The step starts the workflow “${{ workflow: name }}”, and it is not on this computer.`;
      case "badPayload":
        return withheld(workflowMisfitText(failure, m));
      case "readOnly":
        return gt`The ${{ service }} account can read there, not write.`;
      case "notANumber":
        return gt`The step compares numbers, and “${{ text: name }}” is not one.`;
      case "notApproved":
        return gt`No approval before this step showed which commit to merge: nothing was merged.`;
      case "newCommits":
        return gt`New commits came after the approval: nothing was merged.`;
      case "refused":
        return workflowPauseNote(failure, m, { correctsHere: true })?.text ?? "";
      case "unverified":
        return gt`The step was tried again, and nothing more was written.`;
      case "unsupported":
        return gt`This step comes from a newer version of Yunoo.`;
      case "maybeStarted":
        return gt`The link to ${{ machine: name }} was made again before it said whether the bot started, and Yunoo cannot find out: the bot may already be at work there.`;
      case "agentCut":
        return gt`${{ machine: name }} restarted, and the bot was cut off.`;
      case "agentMachineOff":
        if (failure.notConfirmed === true) {
          return gt`${{ machine: name }} could not be reached for more than 7 days in all, and has not confirmed that the bot got its instructions.`;
        }
        return gt`${{ machine: name }} could not be reached for more than 7 days in all. The bot may still be at work there.`;
      case "agentThreadGone":
        return gt`${{ machine: name }} restarted and cut the bot off, and its thread is no longer there to go on in.`;
      case "agentThreadMoved":
        return gt`${{ machine: name }} restarted and cut the bot off, and its thread has had another turn since. Yunoo added nothing to it.`;
      case "mayStillWork":
        if (failure.notAsked === true) {
          return gt`The run was stopped, but the bot may still be at work on ${{ machine: name }}. Yunoo does not stop it, because someone may have written in the same thread. Open that thread on ${{ machine: name }}, and stop the bot there if needed.`;
        }
        return gt`The run was stopped, but ${{ machine: name }} has not confirmed that the bot stopped, so it may still be at work there. Yunoo asks again by itself. A read-only link to ${{ machine: name }} cannot stop it: make the link again with more access, or stop the bot there.`;
      default:
        return null;
    }
  };
  return {
    short: (failure: WorkflowStepFailure | undefined) =>
      shortly(failure) ?? gt`a step could not finish`,
    /** Of what started the run, when its description could not be read. */
    shortOfTrigger: (failure: WorkflowStepFailure | undefined) =>
      shortly(failure) ?? gt`its description could not be read`,
    long: (failure: WorkflowStepFailure | undefined) =>
      sentence(failure) ?? gt`The step could not finish.`,
    /** What started the run, by its name when it has one, could not be read whole. */
    unreadTrigger: (name: string | null) =>
      name === null
        ? gt`The description of what started the run could not be read.`
        : gt`The description of ${{ item: name }} could not be read.`,
    /** Whether `long` says why; if not, only the service's own words do. */
    isExplained: (failure: WorkflowStepFailure | undefined) => sentence(failure) !== null,
  };
}

/** Whether a person said the step was done already, so the run wrote nothing there. */
export const isSaidDone = (result: Schema.Json | undefined) =>
  typeof result === "object" && result !== null && "isSaidDone" in result;

type Did = Pick<AutomationRunDid, "type" | "action" | "count" | "to" | "isSaidDone">;

/** What steps of one kind did: "comment posted", "2 comments posted". Null for one that only reads or decides. */
export function useDidText() {
  const gt = useGT();
  const plain = (did: Did): string | null => {
    const { count, to } = did;
    switch (did.type) {
      case "notify":
        return gt`${plural(
          { count },
          {
            one: "message sent",
            other: part`${{ count }} messages sent`,
          },
        )}`;
      case "prompt":
        return gt`${plural(
          { count },
          { one: "prompt sent", other: part`${{ count }} prompts sent` },
        )}`;
      case "workflow":
        return gt`${plural(
          { count },
          { one: "workflow run", other: part`${{ count }} workflows run` },
        )}`;
      case "issue":
      case "pullRequest":
        break;
      default:
        return null;
    }
    switch (did.action) {
      case "comment":
        if (did.isSaidDone === true) {
          return gt`${plural(
            { count },
            {
              one: "comment marked as already posted",
              other: part`${{ count }} comments marked as already posted`,
            },
          )}`;
        }
        return gt`${plural(
          { count },
          { one: "comment posted", other: part`${{ count }} comments posted` },
        )}`;
      case "create":
        return gt`${plural(
          { count },
          { one: "issue filed", other: part`${{ count }} issues filed` },
        )}`;
      case "setState":
        return to === undefined ? gt`state changed` : gt`moved to ${{ state: to }}`;
      case "setPriority":
        switch (to) {
          case "urgent":
            return gt`priority set to Urgent`;
          case "high":
            return gt`priority set to High`;
          case "medium":
            return gt`priority set to Medium`;
          case "low":
            return gt`priority set to Low`;
          case "none":
            return gt`priority taken off`;
          default:
            return gt`priority changed`;
        }
      case "replaceLabels":
      case "label":
        return gt`labels changed`;
      case "replaceAssignees":
        return gt`assigned`;
      case "merge":
        return gt`merged`;
      default:
        return null;
    }
  };
  return (did: Did & Pick<AutomationRunDid, "isFixed">): string | null => {
    const result = plain(did);
    return result === null || did.isFixed !== true
      ? result
      : gt`${{ result }} (after a correction)`;
  };
}
/** How a line of the history looks: its mark, and whether it is faded. */
export type LineTone = "done" | "failed" | "waiting" | "warning" | "running" | "nothing";

/** Of what did not happen, only what the owner has to act on stands out. */
export const eventTone = ({ about }: AutomationEvent): LineTone =>
  about?.code === "nothingRead" ? "warning" : "nothing";

/** Why a run did none of its steps; null for one that had begun. */
export function useNotBegunText() {
  const gt = useGT();
  return (run: Pick<AutomationHistoryRun, "status" | "pausedBeforeStart">): string | null =>
    run.pausedBeforeStart === true
      ? gt`not started, it was paused first`
      : run.status === "skipped"
        ? gt`ignored, it no longer suits what starts it`
        : null;
}

/** What came of a run, in a line: "VEL-52: 2 comments posted". */
export function useRunLine(environmentId: EnvironmentId) {
  const gt = useGT();
  const locale = useLocale();
  const did = useDidText();
  const failure = useFailureText();
  const notBegun = useNotBegunText();
  const opening = useOpening();
  const withheld = useWithheldText();
  const { moment } = useMoments();
  const { bots } = useBotsOf(environmentId);
  /** Bots alone at work: what they wrote is not known here. */
  const botsWorked = (did: AutomationRunDid | undefined) => {
    if (did === undefined) return gt`finished, nothing to write`;
    const name = bots.find((bot) => bot.id === did.bot)?.name;
    return name === undefined
      ? // Several steps of one bot, deleted since, are still one bot's work.
        gt`${plural({ count: did.bot === undefined ? did.count : 1 }, { one: "a bot worked", other: "bots worked" })}`
      : gt`${{ bot: name }} worked`;
  };
  return (run: AutomationHistoryRun): { readonly tone: LineTone; readonly text: string } => {
    const said = ((): { readonly tone: LineTone; readonly text: string } => {
      const never = notBegun(run);
      const away = workflowWaitsFor(run);
      if (never !== null) return { tone: "nothing", text: never };
      switch (run.status) {
        case "running":
          return { tone: "running", text: gt`running…` };
        case "waiting":
          return waitsForPerson(run.status, run.detail, run.atType)
            ? { tone: "waiting", text: gt`waiting for your answer` }
            : away !== null
              ? {
                  tone: "running",
                  text: gt`waiting for ${{ machine: away.machine }}, which is off`,
                }
              : (run.detail ?? "").startsWith("agent ")
                ? { tone: "running", text: gt`a bot is at work` }
                : (run.detail ?? "").startsWith("queue ")
                  ? { tone: "running", text: gt`waiting for its turn` }
                  : { tone: "running", text: gt`waiting before it goes on` };
        case "paused": {
          const why =
            run.failed === undefined
              ? gt`stopped before the end`
              : run.failed.step === AUTOMATION_TRIGGER_ID
                ? failure.shortOfTrigger(run.failed.failure)
                : failure.short(run.failed.failure);
          return {
            tone: "failed",
            text:
              run.resumesAt === null
                ? why
                : gt`${{ problem: why }}, tries again ${{ when: moment(run.resumesAt) }}`,
          };
        }
        case "stopped":
          return { tone: "failed", text: gt`stopped before the end` };
        case "cancelled":
          return { tone: "nothing", text: gt`stopped before the end` };
        case "completed": {
          const all = run.did.flatMap((each) => did(each) ?? []);
          return {
            tone: "done",
            text:
              all.length === 0
                ? botsWorked(run.did.find((each) => each.type === "bot"))
                : new Intl.ListFormat(locale, { type: "unit", style: "short" }).format(all),
          };
        }
        default:
          return { tone: "nothing", text: gt`in a state this version of Yunoo does not know` };
      }
    })();
    const { item } = run;
    return {
      ...said,
      text: withheld(
        item === undefined
          ? opening(said.text, ...bots.map((bot) => bot.name))
          : gt`${{ item: item.name }}: ${{ result: said.text }}`,
      ),
    };
  };
}

/** Why a start did not happen, in a line: "VEL-47: ignored, no longer in Triage". */
export function useEventLine() {
  const gt = useGT();
  const locale = useLocale();
  const projects = useProjects();
  const opening = useOpening();
  const withheld = useWithheldText();
  const projectOf = (about: AutomationEvent["about"]) =>
    projects.find((each) => each.id === about?.project)?.title ?? about?.project;
  /** The one source of a service a line is about, by what its service calls it. */
  const kindOf = (name: string, scope: string) =>
    scope.includes("/") ? "repository" : name === "jira" ? "jiraProject" : "team";
  const sourceNames = (sources: NonNullable<AutomationEvent["about"]>["sources"]) =>
    (sources ?? []).map(({ name, scope }) =>
      scope === undefined || scope === name
        ? sourceName(name)
        : scope.includes("/")
          ? scope
          : `${sourceName(name)} (${scope})`,
    );
  const listed = (names: ReadonlyArray<string>) =>
    new Intl.ListFormat(locale, { type: "conjunction", style: "long" }).format(names);
  const why = ({ about, reason }: AutomationEvent): string => {
    const count = about?.count ?? 0;
    const name = about?.name ?? "";
    const at = projectOf(about) ?? gt`the project`;
    const busiest = new Intl.ListFormat(locale, { type: "unit", style: "short" }).format(
      (about?.busiest ?? []).map((each) => `${each.name} (${each.count})`),
    );
    const service = sourceName(name) || gt`the service`;
    const scope = about?.scope;
    const sources = sourceNames(about?.sources);
    const unread = listed(sources);
    const others = listed(sourceNames(about?.others));
    const ofPullRequests = about?.field === "pullRequests";
    switch (about?.code) {
      case "running":
        return gt`ignored, a run was still going on`;
      case "queueFull":
        return gt`ignored, ${{ count }} runs were already waiting`;
      case "dropped":
        return gt`${plural(
          { count },
          {
            one: "the start kept during the pause was dropped",
            other: part`the ${{ count }} starts kept during the pause were dropped`,
          },
        )}`;
      case "noLongerMatches":
        switch (name === "" ? undefined : about.field) {
          case "state":
            return gt`ignored, no longer in ${{ state: name }}`;
          case "label":
            return gt`ignored, no longer has the label ${{ label: name }}`;
          case "author":
            return gt`ignored, not opened by ${{ author: name }}`;
          case "team":
            return gt`ignored, no longer in the team ${{ team: name }}`;
          case "assignee":
            return gt`ignored, no longer assigned to ${{ person: name }}`;
          default:
            return gt`ignored, it no longer suits what starts it`;
        }
      case "pausedBeforeStart":
        return gt`not started, it was paused first`;
      case "notStopped":
        return gt`a waiting run could not be stopped, it may still start`;
      case "pausedByBot":
        return gt`paused by ${{ bot: name }}`;
      case "tooManyStarts":
      case "tooManyWrites":
        return gt`paused by itself: it started ${{ count }} times in an hour`;
      case "tooManyMeanwhile":
        return gt`${plural(
          { count },
          {
            one: part`paused by itself: ${{ count }} more start came while it caught up`,
            other: part`paused by itself: ${{ count }} more starts came while it caught up`,
          },
        )}`;
      case "tooManyStartsHere":
        return busiest === ""
          ? gt`paused by itself: your automations with a bot started ${{ count }} times in an hour`
          : gt`paused by itself: your automations with a bot started ${{ count }} times in an hour. The most active: ${{ automations: busiest }}`;
      case "skippedWhileOff":
        return gt`not started, Yunoo was off at that time`;
      case "offTooLong":
        return gt`not started, Yunoo was off for more than twelve hours`;
      case "couldNotRun":
        return gt`not started, its version could not run at that time: it waits for the next one`;
      case "readIncomplete":
        return gt`too many changes at once in ${{ project: at }}, only the latest ${{ count }} were read`;
      case "gaveUp":
        return gt`not started, it failed for an hour`;
      case "stillFailing":
        return gt`not started yet, it has failed for an hour: it will start once it can`;
      case "givenUpByPublishing":
        return gt`given up, the version it waited on could no longer be read`;
      case "droppedByPublishing":
        return gt`${plural(
          { count },
          {
            one: "the start that was waiting was dropped when the automation changed",
            other: part`the ${{ count }} starts that were waiting were dropped when the automation changed`,
          },
        )}`;
      case "notReadBefore":
        return gt`what came in and was not read yet when the automation changed starts nothing`;
      case "notReadMeanwhile":
        return gt`what came in while the automation could not be read starts nothing`;
      case "uncheckedLabel":
        return gt`${{ project: at }} has too many labels to check that “${{ label: name }}” still exists`;
      case "ownItem":
        return gt`ignored, an automation created it`;
      case "ownChange":
        return gt`ignored, an automation made this change`;
      case "olderIssuesUnknown":
        return gt`some older issues of ${{ project: at }} may have matched already, those start nothing for now`;
      case "notWatchedYet":
        return gt`${{ project: at }} could not be read yet, what is created meanwhile will start it later`;
      case "unavailable":
        if (scope === undefined) return gt`${{ service }} did not answer for ${{ project: at }}`;
        switch (kindOf(name, scope)) {
          case "repository":
            return gt`the repository ${{ repository: scope }} does not answer for ${{ project: at }}: what it holds will start once it is back`;
          case "jiraProject":
            return gt`the Jira project ${{ jiraProject: scope }} does not answer for ${{ project: at }}: what it holds will start once it is back`;
          default:
            return gt`the team ${{ team: scope }} does not answer for ${{ project: at }}: what it holds will start once it is back`;
        }
      case "sourceGone":
        switch (kindOf(name, scope ?? "")) {
          case "repository":
            return gt`the repository ${{ repository: scope ?? "" }} has not been found in ${{ project: at }} for about an hour. What comes there starts nothing. If it comes back, the automation starts again from then`;
          case "jiraProject":
            return gt`the Jira project ${{ jiraProject: scope ?? "" }} has not been found in ${{ project: at }} for about an hour. What comes there starts nothing. If it comes back, the automation starts again from then`;
          default:
            return gt`the team ${{ team: scope ?? "" }} has not been found in ${{ project: at }} for about an hour. What comes there starts nothing. If it comes back, the automation starts again from then`;
        }
      case "partlyConnected":
        return ofPullRequests
          ? gt`${plural(
              { count: sources.length },
              {
                one: part`${{ sources: unread }} is not connected for ${{ project: at }}: only pull requests from ${{ others }} start this automation`,
                other: part`${{ sources: unread }} are not connected for ${{ project: at }}: only pull requests from ${{ others }} start this automation`,
              },
            )}`
          : gt`${plural(
              { count: sources.length },
              {
                one: part`${{ sources: unread }} is not connected for ${{ project: at }}: only issues from ${{ others }} start this automation`,
                other: part`${{ sources: unread }} are not connected for ${{ project: at }}: only issues from ${{ others }} start this automation`,
              },
            )}`;
      case "partlyFound":
        return ofPullRequests
          ? gt`${plural(
              { count: sources.length },
              {
                one: part`${{ sources: unread }} was not found for ${{ project: at }}: only pull requests from ${{ others }} start this automation`,
                other: part`${{ sources: unread }} were not found for ${{ project: at }}: only pull requests from ${{ others }} start this automation`,
              },
            )}`
          : gt`${plural(
              { count: sources.length },
              {
                one: part`${{ sources: unread }} was not found for ${{ project: at }}: only issues from ${{ others }} start this automation`,
                other: part`${{ sources: unread }} were not found for ${{ project: at }}: only issues from ${{ others }} start this automation`,
              },
            )}`;
      case "nothingRead": {
        const [first = service, second] = sources;
        return second !== undefined && sources.length === 2
          ? gt`nothing can start this automation: neither ${{ first }} nor ${{ second }} can be read for ${{ project: at }}`
          : gt`nothing can start this automation: ${{ sources: sources.length === 0 ? first : unread }} cannot be read for ${{ project: at }}`;
      }
      case "answersAgain":
        if (scope !== undefined) {
          switch (kindOf(name, scope)) {
            case "repository":
              return gt`the repository ${{ repository: scope }} answers again for ${{ project: at }}`;
            case "jiraProject":
              return gt`the Jira project ${{ jiraProject: scope }} answers again for ${{ project: at }}`;
            default:
              return gt`the team ${{ team: scope }} answers again for ${{ project: at }}`;
          }
        }
        return name === ""
          ? gt`${{ project: at }} can be read again`
          : gt`${{ service }} answers again for ${{ project: at }}`;
      case "disconnected":
        return gt`${{ service }} was not connected, so ${{ project: at }} was not read`;
      case "missingTool":
        return gt`the tool for ${{ service }} was not installed, so ${{ project: at }} was not read`;
      case "waiting":
        return gt`${{ service }} asked to wait, so ${{ project: at }} was not read`;
      case "notConnected":
        return gt`${{ project: at }} has no app connected`;
      case "missingProject":
        return gt`its project was not found`;
      case "tooManyCalls":
        return gt`call refused, too many came at once`;
      case "badSignature":
        return gt`call refused, its signature is wrong`;
      case "closedUnsigned":
        return gt`its address was closed to the Internet: it no longer checks the signature of calls`;
      case "closedNoCall":
        return gt`its address was closed to the Internet: it no longer starts on a call`;
      case "closedCopied":
        return gt`its address was closed to the Internet: Yunoo could not tell that you opened it here, for example because its data was copied or restored. Open it again if you need it`;
      case "off":
        return gt`call refused, the automation was off`;
      case "couldNotStart":
        return gt`call received, but the run could not start`;
      case "duplicate":
        return gt`ignored, the same call came again`;
      case "heldFull":
        return gt`not kept, too many starts were already waiting`;
      // Noted by an older server, which gave its reason in words alone.
      case undefined:
        return reason;
      default:
        return gt`no run started, for a reason this version of Yunoo does not know`;
    }
  };
  return (event: AutomationEvent): string => {
    const said = why(event);
    const { about } = event;
    const line = withheld(
      about?.item === undefined
        ? opening(
            said,
            projectOf(about),
            sourceName(about?.name ?? ""),
            ...sourceNames(about?.sources),
          )
        : gt`${{ item: about.item.name }}: ${{ result: said }}`,
    );
    return event.count > 1 ? gt`${{ line }} (${{ count: event.count }} times)` : line;
  };
}
