import { useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Automation,
  AutomationConflictError,
  type AutomationGraph,
  AutomationNotFoundError,
  AutomationPausedError,
  type AutomationProjectServices,
  AutomationRpcError,
  AutomationRunError,
  type AutomationSummary,
  type AutomationTryResult,
  type EnvironmentId,
  whileRunningOf,
} from "@yunoo/contracts";
import { IconGitPullRequest, IconInbox, IconSend, IconTicket } from "@tabler/icons-react-native";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useResolveClassNames } from "uniwind";

import { BotFace } from "../../components/BotFace";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { automationEnvironment } from "../../state/automations";
import { useAtomCommand } from "../../state/use-atom-command";
import { AutomationIcon, serviceName } from "./AutomationIcon";
import { useFailureText } from "./automationRunText";
import { botOf, type StepBots, useProjectAt, useStepBots, useStepName } from "./automationStepText";
import { useWithheldText } from "./automationText";
import { useSilentText } from "./automationTryText";
import {
  type ForReal,
  graphTrouble,
  type ToWriteGroup,
  type ToWriteLine,
  tryStoppedAt,
  useForReal,
} from "./useForReal";

const isDeleted = Schema.is(AutomationNotFoundError);
const isConflict = Schema.is(AutomationConflictError);
const isPaused = Schema.is(AutomationPausedError);
const isRunError = Schema.is(AutomationRunError);
/** The server answered no. After anything else, the run may have started. */
const isRefusal = Schema.is(AutomationRpcError);

/** What the person is asked to agree to: what a try showed of the version that runs. */
interface Asked {
  readonly trial: AutomationTryResult;
  readonly graph: AutomationGraph;
  readonly version: number;
  /** The services of the projects its steps write on. */
  readonly services: AutomationProjectServices;
}

interface Problem {
  readonly text: string;
  /** `send`: the same list can be sent again. `renew`: only a new one can. */
  readonly next: "send" | "renew";
  /** No answer came: it may have started. */
  readonly isUnsure?: boolean;
}

/** What the sheet says a run did not start for, and whether the same list can be sent again. */
function useProblem() {
  const gt = useGT();
  /** `wasUnsure`: this list was sent before, and no answer came. */
  return (failure: unknown, on: string, wasUnsure: boolean): Problem => {
    const renew = (text: string): Problem => ({ text, next: "renew" });
    // The server looks at these before it looks at the list: it does not tell whether it ran.
    if (wasUnsure && (isConflict(failure) || isPaused(failure) || isDeleted(failure))) {
      return renew(
        gt`This list can no longer be used, and it may have started the first time. Look at the history before you run it again.`,
      );
    }
    if (isConflict(failure)) {
      return renew(
        gt`It was published again since this list was made: nothing was written. Look at the new list first.`,
      );
    }
    if (isPaused(failure)) {
      return renew(gt`It was paused meanwhile: nothing was written. Turn it on to run it.`);
    }
    if (isDeleted(failure)) return renew(gt`This automation was deleted.`);
    const code = isRunError(failure) ? failure.code : undefined;
    if (!isRefusal(failure) || code === "startUnknown") {
      return {
        // Asked again with the same try, it is the same run, never a second one.
        text: gt`It may not have started. You can safely send it again: the same list never runs twice.`,
        next: "send",
        isUnsure: true,
      };
    }
    if (isRunError(failure) && failure.trouble !== undefined) {
      const service = serviceName(failure.service ?? "") || gt`The tracker`;
      return {
        text: gt`${{ service }} could not be read: nothing was written. Try again in a moment.`,
        next: "send",
      };
    }
    switch (code) {
      case "noLongerSuits":
        return renew(gt`${{ item: on }} no longer suits what starts it: nothing was written.`);
      case "itemChanged":
        return renew(
          gt`${{ item: on }} changed since this list was made: nothing was written. Look at the new list first.`,
        );
      case "tryUsed":
        return renew(
          gt`It already ran since this list was made. To run it once more, look at the new list first.`,
        );
      case "running":
        return {
          text: gt`A run is still going on: nothing was written, and nothing will start later. Run it once that one is over.`,
          next: "send",
        };
      case "queueFull":
        return {
          text: gt`Too many runs already wait their turn: nothing was written, and nothing will start later. Run it once fewer do.`,
          next: "send",
        };
      case "tryForgotten":
      case "tryStopped":
      case "tryOther":
      case "tryNeeded":
      case "callGone":
        return renew(
          gt`This list can no longer be used: nothing was written. Look at the new list first.`,
        );
      default:
        return renew(gt`It could not be run.`);
    }
  };
}

/** Runs an automation that is on, after a list of all it will really write. */
export function AutomationRunNow(props: {
  readonly environmentId: EnvironmentId;
  readonly automation: AutomationSummary;
  /** It is on and can start. What was sent stays told after it no longer is. */
  readonly isOffered: boolean;
  readonly isAway: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { automation, environmentId } = props;
  const mayRun = useAtomValue(automationEnvironment.runNow.permissionAtom(environmentId));
  const read = useAtomCommand(automationEnvironment.read, { reportFailure: false });
  const tryIt = useAtomCommand(automationEnvironment.tryIt, { reportFailure: false });
  const runNow = useAtomCommand(automationEnvironment.runNow, { reportFailure: false });
  const bots = useStepBots(environmentId);
  const stepName = useStepName(bots);
  const failureText = useFailureText();
  const silentText = useSilentText();
  const withheld = useWithheldText();
  const problemOf = useProblem();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState<"list" | "send" | null>(null);
  // Taken in the handler itself: a second tap can land before the buttons show it.
  const acting = useRef(false);
  const act = async (what: "list" | "send", work: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(what);
    await work();
    acting.current = false;
    setBusy(null);
  };

  /** Closed while a new list was read: that list is not put up again by itself. */
  const closings = useRef(0);
  /** Why there is no list to agree to: said in the sheet when it is up, else over the page. */
  const cannot = (why: string) => {
    if (isOpen) setProblem({ text: why, next: "renew" });
    else Dialog.alert(gt`It was not run`, why);
  };
  /** Nothing was written: the server was only asked to read. */
  const unread = (failure: unknown) => {
    if (isDeleted(failure)) return gt`This automation was deleted.`;
    if (!isRunError(failure)) return gt`What it would write could not be read. Try again.`;
    const service = serviceName(failure.service ?? "") || gt`The tracker`;
    switch (failure.trouble) {
      case "disconnected":
        return failure.toolMissing === true
          ? gt`${{ service }} could not be read: its tool is not installed on the computer.`
          : gt`${{ service }} could not be read: it is not connected. Connect it on the computer.`;
      case "unavailable":
        return gt`${{ service }} could not be read: it is not answering for now. Try again in a moment.`;
      case "waiting":
        return gt`${{ service }} could not be read: it asks to wait. Try again in a moment.`;
      default:
        return gt`What it would write could not be read: ${{ problem: withheld(failure.problem) }}`;
    }
  };
  /** The version that runs, or why it cannot be run from here. */
  const runnable = (now: Automation) => {
    if (!now.enabled || now.publishedVersion === null) return gt`It is paused: turn it on first.`;
    if (now.published === null) return gt`It can no longer be read`;
    switch (graphTrouble(now.published, bots)) {
      case "unset":
        return gt`A step is still to set up: nothing was run.`;
      case "unknown":
        return gt`A step of this automation is one this version cannot do: nothing was run.`;
      case null:
        return {
          graph: now.published,
          version: now.publishedVersion,
          services: now.services ?? {},
        };
    }
  };

  const makeList = async () => {
    const before = closings.current;
    const now = await read({ environmentId, input: { id: automation.id } });
    if (closings.current !== before) return;
    if (now._tag === "Failure") return cannot(unread(squashAtomCommandFailure(now)));
    const what = runnable(now.value);
    if (typeof what === "string") return cannot(what);
    const tried = await tryIt({
      environmentId,
      input: { id: automation.id, graph: what.graph },
    });
    if (closings.current !== before) return;
    if (tried._tag === "Failure") return cannot(unread(squashAtomCommandFailure(tried)));
    const trial = tried.value;
    const stopped = tryStoppedAt(trial);
    if (stopped !== undefined) {
      const step = what.graph.steps.find((each) => each.id === stopped.step);
      const why =
        stopped.failure === undefined
          ? withheld(stopped.text ?? "")
          : failureText.long(stopped.failure);
      return cannot(
        [
          step === undefined
            ? gt`What starts it could not be read.`
            : gt`The step “${{ step: stepName(step) }}” cannot be done now.`,
          why,
        ]
          .filter((text) => text !== "")
          .join(" "),
      );
    }
    if (trial.on === null && trial.items !== undefined) {
      return cannot(silentText(trial) ?? gt`No issue or pull request suits what starts it yet`);
    }
    setProblem(null);
    setAsked({ ...what, trial });
    setIsOpen(true);
  };
  const open = () =>
    act("list", async () => {
      // One that may have started is asked about again as it was: another list could run it twice.
      if (asked !== null && problem?.isUnsure === true) return setIsOpen(true);
      await makeList();
    });
  const send = (what: Asked) =>
    act("send", async () => {
      const wasUnsure = problem?.isUnsure === true;
      setProblem(null);
      const { tryId } = what.trial;
      const result = await runNow({
        environmentId,
        input: {
          id: automation.id,
          version: what.version,
          ...(tryId === undefined ? {} : { tryId }),
        },
      });
      if (result._tag === "Failure") {
        return setProblem(
          problemOf(squashAtomCommandFailure(result), what.trial.on ?? "", wasUnsure),
        );
      }
      setAsked(null);
      setIsOpen(false);
      navigation.navigate("AutomationRun", {
        environmentId,
        automationId: automation.id,
        runId: result.value.runId,
      });
    });

  return (
    <>
      {props.isOffered ? (
        <Button
          fullWidth
          tone="primary"
          label={gt({ context: "start an automation by hand" })`Run now`}
          loading={busy === "list" && !isOpen}
          disabled={props.isAway || !mayRun || busy !== null}
          onPress={() => void open()}
        />
      ) : null}
      {asked === null || !isOpen ? null : (
        <RunNowSheet
          asked={asked}
          automation={automation}
          bots={bots}
          problem={problem}
          busy={busy}
          onSend={() => void send(asked)}
          onRenew={() => void act("list", makeList)}
          onClose={() => {
            closings.current += 1;
            setIsOpen(false);
          }}
        />
      )}
    </>
  );
}

function LineIcon(props: {
  readonly line: ToWriteLine;
  readonly bots: StepBots;
  readonly services: AutomationProjectServices;
}) {
  const { color } = useResolveClassNames("text-foreground");
  const { step } = props.line;
  const project = useProjectAt(props.bots.environmentId)(
    step.type === "issue" || step.type === "pullRequest" ? step.project : undefined,
  );
  switch (step.type) {
    case "bot": {
      const bot = botOf(props.bots, step);
      return bot === undefined ? null : (
        <BotFace environmentId={props.bots.environmentId} bot={bot} mood="idle" size={24} />
      );
    }
    case "notify":
    case "approval":
      return <IconInbox size={22} color={color} />;
    case "prompt":
      return <IconSend size={22} color={color} />;
    case "issue":
    case "pullRequest": {
      const known = props.services[project?.id ?? step.project ?? ""];
      const service = (step.type === "issue" ? known?.issues : known?.pullRequests) ?? undefined;
      return service !== undefined ? (
        <AutomationIcon trigger={null} service={service} />
      ) : step.type === "issue" ? (
        <IconTicket size={22} color={color} />
      ) : (
        <IconGitPullRequest size={22} color={color} />
      );
    }
    default:
      return <AutomationIcon trigger={null} />;
  }
}

/** What a step writes: its action, on what, then its exact text, whole. */
function Line(props: {
  readonly line: ToWriteLine;
  readonly bots: StepBots;
  readonly services: AutomationProjectServices;
}) {
  const gt = useGT();
  const withheld = useWithheldText();
  const { line } = props;
  const title = line.tried?.on?.title ?? "";
  return (
    <ListRowLayout
      leading={<LineIcon {...props} />}
      label={withheld(line.isMaybe ? gt`maybe: ${{ line: line.action }}` : line.action)}
      {...(title === "" ? {} : { description: withheld(title) })}
      meta={[line.text, ...line.more]
        .filter((text) => text !== "")
        .map((text) => (
          <Text key={text} textRole="footnote" className="text-foreground">
            {withheld(text)}
          </Text>
        ))}
    />
  );
}

/** The bot of a line told under the list: one on the way that is sure, whose work has no text. */
const botAtWork = (bots: StepBots, { step, isMaybe }: ToWriteLine) =>
  step.type === "bot" && !isMaybe ? botOf(bots, step) : undefined;

function Group(props: {
  readonly group: ToWriteGroup;
  readonly bots: StepBots;
  readonly services: AutomationProjectServices;
}) {
  const gt = useGT();
  const { bots, group } = props;
  const written = group.lines.filter((line) => botAtWork(bots, line) === undefined);
  const atWork = group.lines.flatMap((line) => {
    const bot = botAtWork(bots, line);
    return bot === undefined ? [] : [{ bot, id: line.step.id }];
  });
  return (
    <View className="gap-3">
      {written.length === 0 ? (
        group.title === null ? null : (
          <Text textRole="footnote" className="px-2 font-yunoo-medium text-foreground-muted">
            {group.title}
          </Text>
        )
      ) : (
        <ListSection {...(group.title === null ? {} : { title: group.title })}>
          {written.map((line) => (
            <Line key={line.step.id} line={line} bots={bots} services={props.services} />
          ))}
        </ListSection>
      )}
      {atWork.map(({ bot, id }) => (
        <View key={id} className="flex-row items-center gap-3 px-1">
          <BotFace environmentId={bots.environmentId} bot={bot} mood="idle" size={28} />
          <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
            {written.length === 0
              ? gt`${{ bot: bot.name }} will get to work, and may change things with its tools.`
              : gt`${{ bot: bot.name }} will also get to work, and may change other things.`}
          </Text>
        </View>
      ))}
      {group.title !== null && group.lines.length === 0 ? (
        <Text textRole="footnote" className="px-2 text-foreground">
          {gt`Nothing more is written.`}
        </Text>
      ) : null}
    </View>
  );
}

function RunNowSheet(props: {
  readonly asked: Asked;
  readonly automation: AutomationSummary;
  readonly bots: StepBots;
  readonly problem: Problem | null;
  readonly busy: "list" | "send" | null;
  readonly onSend: () => void;
  readonly onRenew: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const silentText = useSilentText();
  const { asked, automation, bots, busy, problem } = props;
  const { graph, trial } = asked;
  const forReal: ForReal = useForReal(graph, bots)(trial);
  const silent = silentText(trial);
  const waitsItsTurn =
    whileRunningOf(graph) === "queue" &&
    automation.lastRun != null &&
    automation.lastRun.endedAt === null;
  return (
    <Sheet title={gt`Run now?`} onClose={props.onClose} dismissDisabled={busy === "send"}>
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
      >
        <Text className="text-base text-foreground-muted">
          {!forReal.writes
            ? gt`It runs the automation as it is turned on. Nothing it does writes.`
            : forReal.onItem === null
              ? gt`It will really write:`
              : gt`It will really write on ${{ item: forReal.onItem }}:`}
        </Text>
        {forReal.groups.map((group) => (
          <Group key={group.id} group={group} bots={bots} services={asked.services} />
        ))}
        {silent === null ? null : (
          <Text textRole="footnote" className="text-warning-foreground">
            {silent}
          </Text>
        )}
        {waitsItsTurn ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`The run before it is not over: this one starts once it is.`}
          </Text>
        ) : null}
        {problem === null ? null : (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="text-base text-danger-foreground"
          >
            {problem.text}
          </Text>
        )}
        <View className="gap-2.5">
          {problem?.next === "renew" ? (
            <Button
              fullWidth
              tone="primary"
              label={gt`See the new list`}
              loading={busy === "list"}
              disabled={busy !== null}
              onPress={props.onRenew}
            />
          ) : (
            <Button
              fullWidth
              tone="primary"
              label={gt({ context: "start an automation by hand" })`Run now`}
              loading={busy === "send"}
              disabled={busy !== null}
              onPress={props.onSend}
            />
          )}
          <Button
            fullWidth
            tone="text"
            label={gt`Cancel`}
            disabled={busy === "send"}
            onPress={props.onClose}
          />
        </View>
      </ScrollView>
    </Sheet>
  );
}
