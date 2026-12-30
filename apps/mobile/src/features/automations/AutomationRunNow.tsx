import { useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Automation,
  AutomationConflictError,
  AutomationNotFoundError,
  AutomationPausedError,
  type AutomationProjectServices,
  AutomationRpcError,
  AutomationRunError,
  type AutomationSummary,
  type EnvironmentId,
  whileRunningOf,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BotFace } from "../../components/BotFace";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { automationEnvironment } from "../../state/automations";
import { useAtomCommand } from "../../state/use-atom-command";
import { serviceName } from "./AutomationIcon";
import { type Asked, type Problem, runDoubts } from "./automationRunDoubt";
import { useFailureText } from "./automationRunText";
import { botOf, type StepBots, useStepBots, useStepName } from "./automationStepText";
import { useWithheldText } from "./automationText";
import { AutomationToWrite } from "./AutomationToWrite";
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

/** What the sheet says a run did not start for, and whether the same list can be sent again. */
function useProblem() {
  const gt = useGT();
  const noAnswer: Problem = {
    // Asked again with the same try, it is the same run, never a second one.
    text: gt`It may not have started. You can safely send it again: the same list never runs twice.`,
    next: "send",
    mayHaveStarted: true,
  };
  /** `wasUnsure`: this list was sent before, and no answer came. */
  const problemOf = (failure: unknown, on: string, wasUnsure: boolean): Problem => {
    const renew = (text: string): Problem => ({ text, next: "renew" });
    const code = isRunError(failure) ? failure.code : undefined;
    // The server can say these before it looks at the list: they do not tell whether it ran.
    if (
      wasUnsure &&
      (isConflict(failure) ||
        isPaused(failure) ||
        isDeleted(failure) ||
        (isRunError(failure) && code === undefined && failure.trouble === undefined))
    ) {
      return {
        ...renew(
          gt`This list can no longer be used, and it may have started the first time. Look at the history before you run it again.`,
        ),
        mayHaveStarted: true,
      };
    }
    // Its storage failed, or this device lost the right to: the list itself is still good.
    if (wasUnsure && isRefusal(failure) && !isRunError(failure)) {
      return {
        text: gt`It could not be run this time, but it may have started the first time. You can safely send it again: the same list never runs twice.`,
        next: "send",
        mayHaveStarted: true,
      };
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
    if (!isRefusal(failure) || code === "startUnknown") return noAnswer;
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
  return { noAnswer, problemOf };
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
  const { noAnswer, problemOf } = useProblem();
  const doubt = runDoubts(environmentId, automation.id);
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
    // Its owner asked for another list, told that the one before may have run.
    doubt.clear(asked?.trial);
    setProblem(null);
    setAsked({ ...what, trial });
    setIsOpen(true);
  };
  const open = () =>
    act("list", async () => {
      // One that may have started is asked about again as it was: another list could run it twice.
      const kept = doubt.get();
      if (kept !== undefined) {
        setAsked(kept.asked);
        setProblem(kept.problem);
        return setIsOpen(true);
      }
      await makeList();
    });
  const send = (what: Asked) =>
    act("send", async () => {
      const before = doubt.get();
      // Another list may have started since this one was made: that one is asked about first.
      if (before !== undefined && before.asked.trial !== what.trial) {
        setAsked(before.asked);
        return setProblem(before.problem);
      }
      const wasUnsure = before !== undefined;
      // Kept before it is sent: its page can be left before the answer comes.
      doubt.keep({ asked: what, problem: noAnswer });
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
        const why = problemOf(squashAtomCommandFailure(result), what.trial.on ?? "", wasUnsure);
        if (why.mayHaveStarted !== true) doubt.clear(what.trial);
        // Its page may have been left since, and a newer list sent.
        else if (doubt.get()?.asked.trial === what.trial) doubt.keep({ asked: what, problem: why });
        return setProblem(why);
      }
      doubt.clear(what.trial);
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

/** The bot of a line told under the list: one on the way that is sure, whose work has no text. */
const botAtWork = (bots: StepBots, { step, isMaybe }: ToWriteLine) =>
  step.type === "bot" && !isMaybe ? botOf(bots, step) : undefined;

export function Group(props: {
  readonly group: ToWriteGroup;
  readonly bots: StepBots;
  readonly services: AutomationProjectServices;
}) {
  const gt = useGT();
  const { bots, group } = props;
  const written = group.lines.filter((line) => botAtWork(bots, line) === undefined);
  const atWork = group.lines.flatMap((line) => {
    const named = botAtWork(bots, line);
    return named === undefined ? [] : [{ ...named, id: line.step.id }];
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
            <AutomationToWrite
              key={line.step.id}
              line={line}
              bots={bots}
              services={props.services}
            />
          ))}
        </ListSection>
      )}
      {atWork.map(({ bot, environmentId, id }) => (
        <View key={id} className="flex-row items-center gap-3 px-1">
          <BotFace environmentId={environmentId} bot={bot} mood="idle" size={28} />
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
