import { useAtomValue } from "@effect/atom-react";
import { lossRefused, NO_LOSS, publishLossText } from "@yunoo/client-runtime/automation-loss";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Automation,
  AutomationConflictError,
  AutomationGraphError,
  AutomationId,
  type AutomationInternet,
  AutomationNotFoundError,
  type AutomationPublishLoss,
  AutomationRpcError,
  AutomationStorageError,
  type AutomationSummary,
  type AutomationTrigger,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { automationEnvironment, readAutomationList } from "../../state/automations";
import { useEnvironmentServerConfig } from "../../state/entities";
import { ENVIRONMENT_REQUEST_INTERRUPTED } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { sameGraph } from "./automationForReal.logic";
import { AutomationIcon } from "./AutomationIcon";
import { type StepBots, useStepBots } from "./automationStepText";
import { AutomationToWrite } from "./AutomationToWrite";
import { useTriggerText } from "./automationTriggerText";
import { hasUnknownStep, useBySettings } from "./useForReal";

const isConflict = Schema.is(AutomationConflictError);
const isGraphError = Schema.is(AutomationGraphError);
/** It can come once it was published, when what is noted after that fails. */
const isStorageError = Schema.is(AutomationStorageError);
const isDeleted = Schema.is(AutomationNotFoundError);
/** The server answered no. After anything else, it may have been published. */
const isRefusal = Schema.is(AutomationRpcError);

/** What the server had when the question was put: only that is published. */
interface Asked {
  readonly now: AutomationSummary;
  readonly one: Automation;
  /** What publishing gives up, as the server counted it; undefined for one that does not tell. */
  readonly loss: AutomationPublishLoss | undefined;
}
interface Problem {
  readonly text: string;
  /** Nothing was sent, and what is on screen is true again: it can be published from there. */
  readonly mayPublish?: boolean;
  /** The list still has it: read again, it takes this sheet away, so only once this is closed. */
  readonly wasDeleted?: boolean;
}

/**
 * Publishes an automation again as it is, for one the server cannot start any more. What it says
 * will run is what the server has now, and only that is published.
 */
export function AutomationPublishAgain(props: {
  readonly environmentId: EnvironmentId;
  readonly automation: AutomationSummary;
  readonly isAway: boolean;
  /** The list has something else to say of it by now: it was published, changed or paused. */
  readonly onHeard: (now: AutomationSummary) => void;
  readonly onPublished: (
    now: AutomationSummary,
    answer: Automation,
    loss: AutomationPublishLoss | undefined,
  ) => void;
  /** Whether it was published is not known: only the list can tell. */
  readonly onUnsure: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { automation, environmentId } = props;
  const id = AutomationId.make(automation.id);
  const mayPublish = useAtomValue(automationEnvironment.publish.permissionAtom(environmentId));
  const readList = useAtomCommand(readAutomationList, { reportFailure: false });
  const read = useAtomCommand(automationEnvironment.read, { reportFailure: false });
  const publish = useAtomCommand(automationEnvironment.publish, { reportFailure: false });
  const readLoss = useAtomCommand(automationEnvironment.readPublishLoss, { reportFailure: false });
  const tellsLoss =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.automationPublishLoss ===
    true;
  const bots = useStepBots(environmentId);
  const [asked, setAsked] = useState<Asked | null>(null);
  /** Why it was not published, or that nobody knows: said in the sheet. */
  const [problem, setProblem] = useState<Problem | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  // Taken in the handler itself: a second tap can land before the button shows it.
  const acting = useRef(false);

  const deleted: Problem = { text: gt`This automation was deleted.`, wasDeleted: true };
  const notPublished = (why: string) => Dialog.alert(gt`It was not published`, why);
  const act = (work: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    setIsBusy(true);
    void work().finally(() => {
      acting.current = false;
      setIsBusy(false);
    });
  };

  /** Reads what publishing would put to work, and shows it. Nothing is written yet. */
  const ask = async () => {
    // The draft first, then what publishing it gives up: changed in between, it is refused below.
    const one = await read({ environmentId, input: { id } });
    const list = await readList({ environmentId, input: {} });
    if (one._tag === "Failure" || list._tag === "Failure") {
      const failure = one._tag === "Failure" ? squashAtomCommandFailure(one) : null;
      return notPublished(
        isDeleted(failure) ? gt`This automation was deleted.` : m(ENVIRONMENT_REQUEST_INTERRUPTED),
      );
    }
    const now = list.value.automations.find((each) => each.id === id);
    if (now === undefined) return notPublished(gt`This automation was deleted.`);
    if (now.cannotStart !== "publish") return props.onHeard(now);
    const { draft, published } = one.value;
    // Today's server gives none here, as it cannot read it. Should one give it, it can be compared.
    if (published !== null && !sameGraph(published, draft.graph)) {
      return notPublished(
        gt`Its draft holds changes that do not run yet. Publish it on a computer, where you can see them.`,
      );
    }
    // What this version does not know cannot be shown, and could write anything.
    if (draft.graph.trigger?.type === "unsupported" || hasUnknownStep(draft.graph)) {
      return notPublished(
        gt`A part of this automation is one this version cannot show. Publish it on a computer, where you can see it.`,
      );
    }
    const told = tellsLoss ? await readLoss({ environmentId, input: { id } }) : null;
    setProblem(null);
    // Not read, it is taken for nothing: publishing is then refused with what it would be.
    const loss = told === null ? undefined : told._tag === "Success" ? told.value : NO_LOSS;
    setAsked({ now, one: one.value, loss });
  };
  const publishAsked = async ({ now, one, loss }: Asked) => {
    setProblem(null);
    // Its address can be opened or closed without changing its draft nor its version.
    const again = await read({ environmentId, input: { id } });
    if (again._tag === "Failure") {
      if (isDeleted(squashAtomCommandFailure(again))) return setProblem(deleted);
      return setProblem({
        text: gt`It was not published: ${{ problem: m(ENVIRONMENT_REQUEST_INTERRUPTED) }}`,
        mayPublish: true,
      });
    }
    const { internet } = again.value;
    const { trigger } = one.draft.graph;
    if (closesAddress(internet, trigger) !== closesAddress(one.internet, trigger)) {
      setAsked({ now, one: { ...one, internet }, loss });
      return setProblem({
        text: gt`It was not published: who can call its address changed meanwhile. Look at what publishing does to it, then publish.`,
        mayPublish: true,
      });
    }
    const result = await publish({
      environmentId,
      input: {
        id,
        baseVersion: one.publishedVersion,
        revision: one.draft.revision,
        ...(loss === undefined ? {} : { agreed: loss }),
      },
    });
    if (result._tag === "Success") {
      setAsked(null);
      return props.onPublished(now, result.value, loss);
    }
    const failure = squashAtomCommandFailure(result);
    if (isDeleted(failure)) return setProblem(deleted);
    const more = lossRefused(failure);
    if (more !== null) {
      setAsked({ now, one, loss: more });
      return setProblem({
        text: gt`It was not published: more would be dropped than what you were told. Look at it, then publish.`,
        mayPublish: true,
      });
    }
    props.onUnsure();
    const text = !isRefusal(failure)
      ? // Sent and never answered: asked again, it first reads whether it still has to be done.
        gt`No answer came: it may have been published. Close this and look at its state before you try again.`
      : isStorageError(failure)
        ? gt`It may have been published: the computer could not save everything. Close this and look at its state before you try again.`
        : isConflict(failure)
          ? gt`It was not published: it was changed or published meanwhile. Close this and look at it again first.`
          : isGraphError(failure)
            ? gt`It was not published: it cannot run like this yet.`
            : gt`It was not published: ${{ problem: failure.message }}`;
    setProblem({ text });
  };

  return (
    <>
      <Button
        size="compact"
        label={gt`Publish`}
        loading={isBusy && asked === null}
        disabled={isBusy || props.isAway || !mayPublish}
        onPress={() => act(ask)}
      />
      {asked === null ? null : (
        <PublishSheet
          environmentId={environmentId}
          asked={asked}
          bots={bots}
          problem={problem}
          isBusy={isBusy}
          onPublish={() => act(() => publishAsked(asked))}
          onClose={() => {
            setAsked(null);
            if (problem?.wasDeleted === true) props.onUnsure();
          }}
        />
      )}
    </>
  );
}

/** Why publishing closes an address open to the Internet, as the server decides; null when it does not. */
export const closesAddress = (
  internet: AutomationInternet | undefined,
  next: AutomationTrigger | null,
): "noCall" | "unsigned" | null => {
  if (internet?.isOpen !== true) return null;
  if (next?.type !== "webhook") return "noCall";
  return next.verifySignature === true || internet.allowsUnsigned ? null : "unsigned";
};

/** What publishing puts to work, step by step with its texts, and what it costs. */
function PublishSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly asked: Asked;
  readonly bots: StepBots;
  readonly problem: Problem | null;
  readonly isBusy: boolean;
  readonly onPublish: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { bots, isBusy, problem } = props;
  const m = useMessages();
  const { loss, now, one } = props.asked;
  const lost = loss === undefined ? null : publishLossText(loss, m);
  const { graph } = one.draft;
  const trigger = useTriggerText(props.environmentId, one.services)(graph.trigger);
  const lines = useBySettings(graph, bots);
  const closes = closesAddress(one.internet, graph.trigger);
  const costs = [
    ...(closes === null
      ? []
      : closes === "unsigned"
        ? [
            gt`Its address closes to the Internet, because calls are no longer signed: online services can no longer call it. You can open it again afterwards.`,
          ]
        : [
            gt`Its address closes to the Internet, because a call no longer starts it: online services can no longer call it.`,
          ]),
    ...(lost === null ? [] : [lost]),
    ...(loss !== undefined || now.publishGivesUp !== true
      ? []
      : [
          now.publishKeepsHeld === true
            ? gt`Of what came in meanwhile, only the starts already waiting can still go.`
            : gt`What came in meanwhile will start nothing.`,
        ]),
  ];
  return (
    <Sheet title={gt`Publish it again?`} onClose={props.onClose} dismissDisabled={isBusy}>
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
      >
        {one.published !== null ? null : (
          <Text className="text-base text-foreground">
            {gt`If the Yunoo it runs on is not up to date, update it first: that may be enough.`}
          </Text>
        )}
        {one.published !== null ? null : (
          <Text className="text-base text-foreground">
            {gt`The version that was running can no longer be read. Publishing puts the current draft to work: it may hold changes you have not published yet.`}
          </Text>
        )}
        <ListSection title={gt`This is what will run:`}>
          <ListRowLayout
            leading={<AutomationIcon trigger={graph.trigger?.type} service={now.triggerService} />}
            label={trigger.name}
            {...(trigger.line === "" ? {} : { description: trigger.line })}
          />
          {lines.map((line) => (
            <AutomationToWrite
              key={line.step.id}
              line={line}
              bots={bots}
              services={one.services ?? {}}
            />
          ))}
        </ListSection>
        {costs.map((text) => (
          <Text key={text} textRole="footnote" className="text-warning-foreground">
            {text}
          </Text>
        ))}
        {now.enabled ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`It stays paused.`}
          </Text>
        )}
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
          {problem !== null && problem.mayPublish !== true ? null : (
            <Button
              fullWidth
              tone="primary"
              label={gt`Publish`}
              loading={isBusy}
              disabled={isBusy}
              onPress={props.onPublish}
            />
          )}
          <Button
            fullWidth
            tone="text"
            label={problem === null || problem.mayPublish === true ? gt`Cancel` : gt`Close`}
            disabled={isBusy}
            onPress={props.onClose}
          />
        </View>
      </ScrollView>
    </Sheet>
  );
}
