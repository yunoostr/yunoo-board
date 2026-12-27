// What each answer to an approval leads to, said beside the question. What is not known is said to
// be: silence would read as "nothing happens".
import {
  type AutomationInboxAhead,
  type AutomationInboxApproval,
  type AutomationInboxBot,
  type AutomationInboxChange,
  type AutomationInboxTarget,
  type AutomationMergePin,
  EnvironmentId,
} from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { serviceName } from "../automations/AutomationIcon";
import { usePriorityName } from "../automations/automationStepText";
import { useAutomationBots, useConjunction, useWithheldText } from "../automations/automationText";
import { type CountedChange, changeLines, isWebAddress } from "./automationAhead.logic";

type Approval = typeof AutomationInboxApproval.Type;

/** A bot an approval names, with its machine; null once it is deleted or out of reach. */
export function useNamedBot(environmentId: EnvironmentId, named: AutomationInboxBot | undefined) {
  const home =
    named?.environment === undefined ? environmentId : EnvironmentId.make(named.environment);
  const bot = useAutomationBots(home).find((each) => each.id === named?.id);
  return bot === undefined ? null : { environmentId: home, bot };
}

/** What an answer does to an item, in a few words. */
function useChangeText() {
  const gt = useGT();
  const priorityName = usePriorityName();
  return ({ action, value = "", unsure, blocked, count }: CountedChange) => {
    switch (blocked) {
      case undefined:
        break;
      case "missingState":
        return gt`cannot move to ${{ state: value }}: this state is gone`;
      case "missingItem":
        return gt`cannot be found`;
      case "notApproved":
        return gt`cannot be merged: its commit is not known`;
      case "newCommits":
        return gt`cannot be merged: it has newer commits than the one you approved`;
      case "closed":
        return gt`cannot be merged: it is closed`;
      default:
        return gt`cannot be changed as things are`;
    }
    switch (action) {
      case "comment":
        return unsure
          ? gt`${plural(
              { count },
              { one: part`may get a comment`, other: part`may get ${{ count }} comments` },
            )}`
          : gt`${plural(
              { count },
              { one: part`gets a comment`, other: part`gets ${{ count }} comments` },
            )}`;
      case "replaceAssignees":
        return unsure ? gt`may be assigned` : gt`will be assigned to ${{ name: value }}`;
      case "setState":
        return gt`moves to ${{ state: value }}`;
      case "setPriority":
        return gt`priority will be set to ${{ priority: priorityName(value) }}`;
      case "replaceLabels":
        return value === ""
          ? gt`loses its labels`
          : gt`labels will be replaced with: ${{ labels: value }}`;
      case "label":
        return gt`gets these labels: ${{ labels: value }}`;
      case "create":
        return unsure ? gt`may be created` : gt`will be created`;
      case "merge":
        return gt`will be merged at commit ${{ commit: value.slice(0, 7) }}, and no later one`;
      default:
        return gt`changes`;
    }
  };
}

/** What an answer does to an item, in order: changes that were already so are told apart, once. */
function useChangeLines() {
  const gt = useGT();
  const list = useConjunction();
  const textOf = useChangeText();
  return (all: ReadonlyArray<AutomationInboxChange>) =>
    changeLines(all).map((line) => {
      const changes = list(line.map(textOf));
      return line[0]?.already === true
        ? gt`${plural(
            { count: line.length },
            {
              one: part`${{ changes }} (already so when you were asked)`,
              other: part`${{ changes }} (all of this was already so when you were asked)`,
            },
          )}`
        : changes;
    });
}

/** Why an item could not be read, or null when it was. */
function useUnreadText() {
  const gt = useGT();
  return ({ unread, service: kind }: AutomationInboxTarget) => {
    if (unread === undefined) return null;
    if (kind === undefined) return gt`Yunoo could not check it.`;
    const service = serviceName(kind);
    switch (unread) {
      case "disconnected":
        return gt`Yunoo could not check it: ${{ service }} is not connected.`;
      case "waiting":
        return gt`Yunoo could not check it: ${{ service }} asks to wait.`;
      case "unavailable":
        return gt`Yunoo could not check it: ${{ service }} is not answering.`;
      default:
        return gt`Yunoo could not check it on ${{ service }}.`;
    }
  };
}

function Target({ target }: { readonly target: AutomationInboxTarget }) {
  const gt = useGT();
  const lines = useChangeLines()(target.changes);
  const unread = useUnreadText()(target);
  const withheld = useWithheldText();
  const { url } = target;
  const [first] = target.changes;
  const title =
    first?.action === "create"
      ? first.value === undefined
        ? gt`New issue`
        : gt`New issue: ${{ title: first.value }}`
      : [target.name, target.title].filter((text) => text !== undefined).join(" · ") ||
        (target.kind === "pullRequest"
          ? gt`A pull request not known yet`
          : gt`An issue not known yet`);
  const isLink = url !== undefined && isWebAddress(url);
  return (
    <View className="gap-0.5">
      <Text
        textRole="body"
        {...(isLink
          ? { accessibilityRole: "link" as const, onPress: () => void tryOpenWebLink(url) }
          : {})}
      >
        {withheld(title)}
      </Text>
      {lines.map((line) => (
        <Text key={line} textRole="footnote" className="text-foreground-muted">
          {withheld(line)}
        </Text>
      ))}
      {unread === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {unread}
        </Text>
      )}
    </View>
  );
}

function Line(props: { readonly text: string }) {
  const withheld = useWithheldText();
  return (
    <Text textRole="footnote" className="text-foreground-muted">
      {withheld(props.text)}
    </Text>
  );
}

/** Says a bot may work after an answer: what it changes is its own choice. */
function BotAfter(props: {
  readonly environmentId: EnvironmentId;
  readonly named: AutomationInboxBot;
}) {
  const gt = useGT();
  const found = useNamedBot(props.environmentId, props.named);
  return (
    <Line
      text={
        found === null
          ? gt`After that, a bot may get to work and change other things.`
          : gt`After that, ${{ name: found.bot.name }} may get to work and change other things.`
      }
    />
  );
}

/** What an answer leads to, as told by a server that may not know all of it. */
interface Told extends AutomationInboxAhead {
  /** An older server told only some of it. */
  readonly partial?: true;
}

function Answer(props: {
  readonly environmentId: EnvironmentId;
  readonly choice: string;
  readonly told: Told;
  /** Pull requests that may be merged further on, by what is not known yet: never told as sure. */
  readonly merges: ReadonlyArray<AutomationMergePin>;
}) {
  const gt = useGT();
  const { told, merges } = props;
  const { targets, bots = [], workflows = [], more, asksAgain, mayAskAgain } = told;
  const { tells, stops, partial } = told;
  const isNothing =
    targets.length + bots.length + workflows.length + merges.length === 0 &&
    [more, asksAgain, mayAskAgain, tells, stops, partial].every((each) => each !== true);
  return (
    <View className="gap-1.5">
      <Text accessibilityRole="header" textRole="body" className="font-yunoo-medium">
        {gt`If you choose “${{ choice: props.choice }}”`}
      </Text>
      {targets.map((target, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- told once, never reordered; two new issues share every field
        <Target key={index} target={target} />
      ))}
      {isNothing ? <Line text={gt`Nothing changes: the automation ends there.`} /> : null}
      {stops ? (
        <Line text={gt`As things are, the automation stops there: a step cannot be done.`} />
      ) : null}
      {bots.map((named) => (
        <BotAfter
          key={`${named.environment ?? ""} ${named.id}`}
          environmentId={props.environmentId}
          named={named}
        />
      ))}
      {workflows.map((name) => (
        <Line
          key={name}
          text={gt`After that, the workflow ${{ name }} may run and change other things.`}
        />
      ))}
      {merges.map((merge) => (
        <Line
          key={merge.url}
          text={gt`${{ name: merge.name }} may be merged at commit ${{ commit: merge.headSha.slice(0, 7) }}, and no later one.`}
        />
      ))}
      {tells ? <Line text={gt`A message may reach your inbox.`} /> : null}
      {asksAgain ? <Line text={gt`The automation asks you again before it goes on.`} /> : null}
      {mayAskAgain ? <Line text={gt`The automation may ask you again further on.`} /> : null}
      {more ? <Line text={gt`More may change, depending on what comes next.`} /> : null}
      {partial ? <Line text={gt`Other things may change, and Yunoo cannot tell which.`} /> : null}
    </View>
  );
}

/**
 * A "yes" as a server told it before it told both answers: a part of it. The merges it named may
 * all depend on a condition, so none is told as a change.
 */
const olderYes = (item: Approval): Told => ({
  targets: (item.issues ?? []).map(({ tracker: service, ...issue }) => ({
    ...issue,
    kind: "issue",
    service,
  })),
  ...(item.botsAfter === undefined ? {} : { bots: item.botsAfter }),
  ...(item.workflowsAfter === undefined ? {} : { workflows: item.workflowsAfter }),
  partial: true,
});

/** What both answers lead to while a request waits. */
export function AutomationAnswersAhead(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Approval;
}) {
  const gt = useGT();
  const { environmentId, item } = props;
  const yes: Told = item.ifApproved ?? olderYes(item);
  const no: Told = item.ifRefused ?? { targets: [], partial: true };
  const told = new Set(
    yes.targets.flatMap(({ url, changes }) =>
      changes.some((change) => change.action === "merge") ? [url] : [],
    ),
  );
  return (
    <View className="gap-5">
      <Answer
        environmentId={environmentId}
        choice={item.approveLabel === "" ? gt`Approve` : item.approveLabel}
        told={yes}
        merges={(item.merges ?? []).filter((merge) => !told.has(merge.url))}
      />
      <Answer
        environmentId={environmentId}
        choice={item.refuseLabel === "" ? gt`Refuse` : item.refuseLabel}
        told={no}
        merges={[]}
      />
    </View>
  );
}
