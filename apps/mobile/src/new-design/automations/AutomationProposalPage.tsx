import { useAtomValue } from "@effect/atom-react";
import { type StaticScreenProps, StackActions, useNavigation } from "@react-navigation/native";
import { NO_LOSS, onceAgreed, publishLossText } from "@yunoo/client-runtime/automation-loss";
import { reviewedChange } from "@yunoo/client-runtime/automation-review";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { findBot } from "@yunoo/client-runtime/state/automations-by-bot";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Automation,
  AutomationConflictError,
  AutomationGraphError,
  AutomationId,
  AutomationNotFoundError,
  type AutomationProposal,
  EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { BotFace } from "../../components/BotFace";
import { serviceName } from "../../features/automations/AutomationIcon";
import { closesAddress } from "../../features/automations/AutomationPublishAgain";
import { Group } from "../../features/automations/AutomationRunNow";
import type { AutomationParams } from "../../features/automations/AutomationScreen";
import { type StepBots, useStepBots } from "../../features/automations/automationStepText";
import { useWhen, useWithheldText } from "../../features/automations/automationText";
import { useSilentText } from "../../features/automations/automationTryText";
import { hasUnknownStep, useForReal } from "../../features/automations/useForReal";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { automationEnvironment, useEnvironmentAutomations } from "../../state/automations";
import { useKnownBots } from "../../state/bot-directory";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdSectionTitle } from "../NdRow";
import { NdText } from "../NdText";
import { RowFormSurface } from "../rows/RowFormSurface";
import { AutomationChanges, useNameOf, WholeAutomation } from "./AutomationChanges";
import { AutomationSteps } from "./AutomationSteps";
import { PageFoot } from "./PageFoot";
import { useOwnRights } from "./useOwnRights";
import { useServiceNeeds } from "./useServiceNeeds";

const isConflict = Schema.is(AutomationConflictError);
const isGone = Schema.is(AutomationNotFoundError);
const isRefusedGraph = Schema.is(AutomationGraphError);

/** Asks before something is written; false when it is closed any other way. */
const confirmed = (request: {
  readonly title: string;
  readonly message: string;
  readonly cancel: string;
  readonly confirm: string;
  readonly destructive?: boolean;
}) =>
  new Promise<boolean>((resolve) =>
    Dialog.alert(
      request.title,
      request.message,
      [
        { text: request.cancel, style: "cancel", onPress: () => resolve(false) },
        {
          text: request.confirm,
          style: request.destructive === true ? "destructive" : "default",
          onPress: () => resolve(true),
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );

function Said(props: {
  readonly children: string;
  readonly tone?: "plain" | "warning" | "text";
  readonly selectable?: boolean;
}) {
  const tone = props.tone ?? "plain";
  return (
    <NdText
      size={tone === "text" ? "body" : "secondary"}
      selectable={props.selectable}
      className={
        tone === "warning" ? "text-nd-attention" : tone === "plain" ? "text-nd-muted" : undefined
      }
      style={{ paddingHorizontal: ND.gutter, paddingVertical: 4 }}
    >
      {props.children}
    </NdText>
  );
}

/** The bot that prepared it, with its name; "A bot" once it is not known here. */
function useProposer(environmentId: EnvironmentId, botId: AutomationProposal["botId"] | null) {
  const gt = useGT();
  const known = useKnownBots();
  const found = botId === null ? null : findBot(known, { environmentId, botId });
  const bot = found?.state === "known" ? found.bot : null;
  return { bot, name: bot?.name ?? gt`A bot` };
}

/** What waits for an answer, live, with the proposal as it was last read. */
function useProposal({ automationId, environmentId }: AutomationParams) {
  const environment = EnvironmentId.make(environmentId);
  const read = useAtomCommand(automationEnvironment.readProposal, { reportFailure: false });
  const list = useEnvironmentQuery(
    automationEnvironment.proposals({ environmentId: environment, input: {} }),
  );
  const [opened, setOpened] = useState<AutomationProposal | null>(null);
  const [failed, setFailed] = useState(false);
  const live = list.data?.proposals.find((each) => each.id === automationId);

  /** Reads it as it is now. Another version takes the place of the one on screen only if asked. */
  const readNow = async (swap: boolean) => {
    const result = await read({
      environmentId: environment,
      input: { id: AutomationId.make(automationId) },
    });
    if (result._tag !== "Success") {
      // Decided or taken back meanwhile: the list says which.
      if (!isGone(squashAtomCommandFailure(result))) setFailed(true);
      return;
    }
    setFailed(false);
    setOpened((now) =>
      now === null || swap || now.stamp === result.value.stamp ? result.value : now,
    );
  };
  const follow = useEffectEvent(readNow);
  const liveKey =
    live === undefined ? null : `${live.stamp} ${live.updatedAt} ${String(live.isStale)}`;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reads the proposal from its server each time its bot or its owner moves it
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the state changes once the server has answered
    if (liveKey !== null) void follow(false);
  }, [liveKey]);

  return {
    opened,
    failed: failed || (list.error !== null && !list.isPending),
    /** Its bot changed it since it was read. */
    hasMoved: opened !== null && live !== undefined && live.stamp !== opened.stamp,
    /** The list came without it: it was decided, or taken back. */
    hasEnded: list.data !== null && live === undefined,
    end: list.data?.ended.find(({ id }) => id === automationId),
    reload: () => {
      list.refresh();
      void readNow(true);
    },
    settle: () => void readNow(false),
  };
}

/** What a run of it did when its bot tried it, without writing. */
function LastTry(props: { readonly proposal: AutomationProposal; readonly bots: StepBots }) {
  const gt = useGT();
  const when = useWhen();
  const silentText = useSilentText();
  const { bots, proposal } = props;
  const forReal = useForReal(proposal.graph, bots);
  const { lastTry } = proposal;
  if (lastTry === null) {
    return (
      <>
        <NdSectionTitle>{gt`Its try`}</NdSectionTitle>
        <Said>{gt`It was not tried.`}</Said>
      </>
    );
  }
  const { at, result } = lastTry;
  const silent = silentText(result);
  const failed = result.steps.some(({ outcome }) => outcome === "failed");
  return (
    <>
      <NdSectionTitle>
        {result.on === null ? gt`Its try` : gt`Its try, on ${{ item: result.on }}`}
      </NdSectionTitle>
      {result.items !== undefined && result.on === null ? (
        <Said>{gt`No issue or pull request suits what starts it yet.`}</Said>
      ) : (
        <View style={{ gap: 12, paddingHorizontal: ND.gutter }}>
          {forReal(result).groups.map((group) => (
            <Group
              key={group.id}
              group={group}
              bots={bots}
              services={proposal.automation?.services ?? {}}
            />
          ))}
        </View>
      )}
      {failed ? <Said tone="warning">{gt`A step of its try failed.`}</Said> : null}
      {silent === null ? null : <Said tone="warning">{silent}</Said>}
      <Said>{gt`Tried ${{ when: when.past(at) }}. Nothing was written: it was a try.`}</Said>
    </>
  );
}

/** Why it cannot be accepted from here as it is on screen; null when it can. */
function useHeld(environmentId: EnvironmentId, proposal: AutomationProposal, bot: string) {
  const gt = useGT();
  const { automation, graph, problems } = proposal;
  const tellsLoss =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.automationPublishLoss ===
    true;
  if (proposal.isStale) {
    return gt`You changed this automation since ${{ name: bot }} prepared this. Ask ${{ name: bot }} to make it again before you apply it.`;
  }
  if (problems.length > 0) {
    return gt`Something is missing before it can run. Finish it on a computer.`;
  }
  // What this version does not know cannot be shown, and could write anything.
  if (graph.trigger?.type === "unsupported" || hasUnknownStep(graph)) {
    return gt`A part of this automation is one this version cannot show. Decide on a computer, where you can see it.`;
  }
  if (automation === null) return null;
  if (automation.publishedVersion !== null && automation.published === null) {
    return gt`The version that runs can no longer be read, so what changes cannot be shown. Decide on a computer.`;
  }
  return tellsLoss
    ? null
    : gt`The Yunoo it runs on is too old to say what applying this gives up. Update it, or decide on a computer.`;
}

/** Applies or refuses what is on screen, and nothing else: its stamp goes with the answer. */
function useDecision(props: {
  readonly environmentId: EnvironmentId;
  readonly proposal: AutomationProposal;
  readonly bot: string;
  readonly onDeciding: (deciding: boolean) => void;
  readonly onSettled: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, proposal } = props;
  const { automation, graph, id, stamp } = proposal;
  const apply = useAtomCommand(automationEnvironment.applyProposal, { reportFailure: false });
  const refuse = useAtomCommand(automationEnvironment.refuseProposal, { reportFailure: false });
  const setEnabled = useAtomCommand(automationEnvironment.setEnabled, { reportFailure: false });
  const read = useAtomCommand(automationEnvironment.read, { reportFailure: false });
  const readLoss = useAtomCommand(automationEnvironment.readPublishLoss, { reportFailure: false });
  const list = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  const [busy, setBusy] = useState<"accept" | "refuse" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Taken in the handler itself: a second tap can land before the buttons show it.
  const acting = useRef(false);
  const act = async (what: "accept" | "refuse", work: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(what);
    setError(null);
    await work();
    acting.current = false;
    setBusy(null);
  };
  const openPage = () => {
    list.refresh();
    navigation.dispatch(StackActions.replace("Automation", { environmentId, automationId: id }));
  };
  const failed = (failure: ReturnType<typeof squashAtomCommandFailure>, otherwise: string) => {
    props.onDeciding(false);
    if (isConflict(failure) || isGone(failure)) {
      props.onSettled();
      return setError(gt`It changed meanwhile: nothing was done.`);
    }
    setError(
      isRefusedGraph(failure)
        ? gt`Something is missing before it can run. Finish it on a computer.`
        : otherwise,
    );
  };

  /** Who can call its address once it is applied, when that changes or stays open. */
  const reachText = async (known: Automation) => {
    const { trigger } = graph;
    if (trigger?.type === "webhook" && trigger.verifySignature === true) return null;
    const now = await read({ environmentId, input: { id } });
    const internet = now._tag === "Success" ? now.value.internet : known.internet;
    switch (closesAddress(internet, trigger)) {
      case "unsigned":
        return gt`Its address closes to the Internet, because calls are no longer signed: online services can no longer call it. You can open it again afterwards.`;
      case "noCall":
        return gt`Its address closes to the Internet, because a call no longer starts it: online services can no longer call it.`;
      case null:
        return internet?.isOpen === true
          ? gt`Its address is open to the Internet, and you accepted calls without a signature: whoever knows it will start this new version.`
          : null;
    }
  };

  const turnOn = async () => {
    const goes = await confirmed({
      title: gt`Turn on “${{ name: proposal.name }}”?`,
      message: gt`From then on, it runs by itself. You can pause it at any time.`,
      cancel: gt`Cancel`,
      confirm: gt`Turn on`,
    });
    if (!goes) return;
    props.onDeciding(true);
    const applied = await apply({ environmentId, input: { id, stamp } });
    if (applied._tag !== "Success") {
      return failed(squashAtomCommandFailure(applied), gt`It could not be applied.`);
    }
    const on = await setEnabled({ environmentId, input: { id, enabled: true } });
    // Its page has the switch: what is left to do is done there.
    if (on._tag !== "Success") {
      Dialog.alert(proposal.name, gt`Everything is saved, but it could not be turned on.`);
    }
    openPage();
  };
  const applyTo = async (known: Automation) => {
    const [reach, told] = await Promise.all([
      reachText(known),
      readLoss({ environmentId, input: { id, stamp } }),
    ]);
    // Not read, it is taken for nothing: the server then refuses, and says what it would be.
    const agreed = told._tag === "Success" ? told.value : NO_LOSS;
    const costs = [publishLossText(agreed, m), reach].filter(Boolean).join("\n");
    const applied = await onceAgreed({
      costs: costs === "" ? null : costs,
      agreed,
      resolve: m,
      ask: (what) =>
        confirmed({
          title: gt`Apply the changes?`,
          message: what,
          cancel: gt`Cancel`,
          confirm: gt`Apply the changes`,
          destructive: true,
        }),
      send: (given) => {
        props.onDeciding(true);
        return apply({
          environmentId,
          input: { id, stamp, ...(given === undefined ? {} : { agreed: given }) },
        });
      },
    });
    if (applied === null) return props.onDeciding(false);
    if (applied._tag !== "Success") {
      return failed(squashAtomCommandFailure(applied), gt`It could not be applied.`);
    }
    openPage();
  };
  const sayNo = async () => {
    const goes = await confirmed({
      title: proposal.name,
      message: proposal.isNew
        ? gt`Throw away what ${{ name: props.bot }} prepared?`
        : gt`Refuse the change ${{ name: props.bot }} proposes? Your automation stays as it is.`,
      cancel: gt`Cancel`,
      confirm: proposal.isNew ? gt`Throw away` : gt`Refuse`,
      destructive: true,
    });
    if (!goes) return;
    props.onDeciding(true);
    const refused = await refuse({ environmentId, input: { id, stamp } });
    if (refused._tag !== "Success") {
      return failed(squashAtomCommandFailure(refused), gt`It could not be refused.`);
    }
    if (navigation.canGoBack()) navigation.goBack();
  };
  return {
    busy,
    error,
    accept: () => void act("accept", () => (automation === null ? turnOn() : applyTo(automation))),
    refuse: () => void act("refuse", sayNo),
  };
}

/** A service it goes through that has no account, and where to connect one. */
function LostService(props: {
  readonly environmentId: EnvironmentId;
  readonly service: string;
  readonly isHost: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, isHost, service } = props;
  const name = serviceName(service);
  const kind = sourceControlClients.find(service)?.kind;
  return (
    <>
      <Said tone="warning">{gt`${{ service: name }} is not connected`}</Said>
      <View className="items-start" style={{ paddingHorizontal: ND.gutter, paddingVertical: 8 }}>
        <Button
          size="compact"
          label={gt`Connect ${{ name }}`}
          onPress={() =>
            isHost && kind !== undefined
              ? navigation.navigate("SettingsSourceControlProvider", { environmentId, kind })
              : navigation.navigate("SettingsIssueTracker", { environmentId, tracker: service })
          }
        />
      </View>
    </>
  );
}

function Review(props: {
  readonly environmentId: EnvironmentId;
  readonly proposal: AutomationProposal;
  readonly isAway: boolean;
  readonly hasMoved: boolean;
  readonly onDeciding: (deciding: boolean) => void;
  readonly onReload: () => void;
  readonly onSettled: () => void;
}) {
  const gt = useGT();
  const when = useWhen();
  const withheld = useWithheldText();
  const { environmentId, hasMoved, isAway, proposal } = props;
  const { automation, graph, threadId } = proposal;
  const bots = useStepBots(environmentId);
  const selectDetail = useSelectWorkspaceDetail();
  const ownRights = useOwnRights(environmentId);
  const listed = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  const services = listed.data?.services;
  const { bot, name } = useProposer(environmentId, proposal.botId);
  const nameOf = useNameOf(graph, services, bots);
  const mayDecide = useAtomValue(automationEnvironment.applyProposal.permissionAtom(environmentId));
  const needs = useServiceNeeds(environmentId, graph, services);
  const lost = needs.filter(({ connection }) => connection === "disconnected");
  // As on the computer: a new one is not turned on without its services, nor before they are known.
  const isChecking =
    proposal.isNew &&
    ((listed.data === null && listed.error === null) ||
      needs.some(({ connection }) => connection === "checking"));
  const lacksService = proposal.isNew && lost.length > 0;
  const held = useHeld(environmentId, proposal, name);
  const decision = useDecision({ ...props, bot: name });
  const change = automation === null ? null : reviewedChange(proposal, ownRights);
  const renamed =
    automation === null || automation.name === proposal.name
      ? []
      : [
          {
            kind: "whole" as const,
            setting: { name: "name", before: automation.name, after: proposal.name },
          },
        ];
  const byBot = [...renamed, ...(change?.byBot ?? [])];
  const noteOf = (id: string) => {
    const mark = proposal.isStale ? undefined : change?.marks.get(id);
    if (mark === undefined) return null;
    return mark.kind === "added"
      ? mark.by === "bot"
        ? gt`Added by ${{ name }}`
        : gt`Added by you`
      : mark.by === "bot"
        ? gt`Changed by ${{ name }}`
        : gt`Changed by you`;
  };
  const missing = [...new Set(proposal.problems.map(({ step }) => step))];
  const note = !mayDecide
    ? gt`This device can look at automations, not change them.`
    : hasMoved
      ? gt`${{ name }} changed this proposal since you opened it.`
      : (decision.error ??
        held ??
        (automation === null || automation.enabled
          ? null
          : automation.publishedVersion === null
            ? gt`It is not turned on, and stays so once this is applied.`
            : gt`It is paused, and stays so once this is applied.`));
  const isBusy = decision.busy !== null;
  return (
    <>
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 24 }}
      >
        <View
          className="flex-row items-center"
          style={{ gap: ND.rowGap, paddingHorizontal: ND.gutter, paddingVertical: 8 }}
        >
          {bot === null ? null : (
            <BotFace environmentId={environmentId} bot={bot} mood="waiting" size={ND.headerFace} />
          )}
          <View className="min-w-0 flex-1">
            <NdText>
              {proposal.isNew
                ? gt`Proposed by ${{ bot: name }}`
                : gt`Change proposed by ${{ bot: name }}`}
            </NdText>
            <NdText size="secondary" className="text-nd-muted">
              {gt`Prepared ${{ when: when.past(proposal.updatedAt) }}. Nothing changes before you agree.`}
            </NdText>
          </View>
        </View>
        {proposal.message === null ? null : (
          <Said tone="text" selectable>
            {withheld(proposal.message)}
          </Said>
        )}
        {threadId === null ? null : (
          <View style={{ paddingHorizontal: ND.gutter, paddingVertical: 8 }}>
            <Button
              size="compact"
              label={gt`Reply to ${{ name }}`}
              onPress={() => selectDetail({ name: "Thread", params: { environmentId, threadId } })}
            />
          </View>
        )}
        {missing.length + lost.length === 0 ? null : (
          <>
            <NdSectionTitle>{gt`What it needs`}</NdSectionTitle>
            {lost.map((need) => (
              <LostService key={need.service} environmentId={environmentId} {...need} />
            ))}
            {missing.map((step) => (
              <Said key={step} tone="warning">
                {step === ""
                  ? gt`The whole automation is not finished`
                  : gt`“${{ name: nameOf(step) }}” is not finished`}
              </Said>
            ))}
          </>
        )}
        {automation === null || change === null || proposal.isStale ? null : (
          <>
            <NdSectionTitle>{gt`What changes`}</NdSectionTitle>
            {byBot.length === 0 ? (
              <Said>{gt`Nothing: it is as your automation is already.`}</Said>
            ) : (
              <AutomationChanges
                changes={byBot}
                before={automation.draft.graph}
                after={graph}
                services={services}
                bots={bots}
              />
            )}
            {automation.published === null || change.byOwner.length === 0 ? null : (
              <>
                <NdSectionTitle>{gt`Your own changes, not applied yet`}</NdSectionTitle>
                <Said>{gt`Applying this proposal makes them run too.`}</Said>
                <AutomationChanges
                  changes={change.byOwner}
                  before={automation.published}
                  after={automation.draft.graph}
                  services={services}
                  bots={bots}
                />
              </>
            )}
          </>
        )}
        <NdSectionTitle>{gt`Its steps`}</NdSectionTitle>
        <AutomationSteps
          graph={graph}
          services={services}
          bots={bots}
          ownRights={ownRights}
          noteOf={noteOf}
        />
        {proposal.isNew ? (
          <>
            <NdSectionTitle>{gt`Every setting, on every path`}</NdSectionTitle>
            <WholeAutomation graph={graph} services={services} bots={bots} ownRights={ownRights} />
          </>
        ) : null}
        <LastTry proposal={proposal} bots={bots} />
      </ScreenScrollView>
      <PageFoot
        note={
          note === null ? null : (
            <NdText
              size="secondary"
              accessibilityLiveRegion="polite"
              className={decision.error === null ? "text-nd-muted" : "text-nd-negative"}
            >
              {note}
            </NdText>
          )
        }
      >
        {!mayDecide ? null : hasMoved ? (
          <View className="flex-1">
            <Button fullWidth tone="primary" label={gt`See the new one`} onPress={props.onReload} />
          </View>
        ) : (
          <>
            <View className="flex-1">
              <Button
                fullWidth
                label={proposal.isNew ? gt`Throw away` : gt`Refuse`}
                loading={decision.busy === "refuse"}
                disabled={isBusy || isAway}
                onPress={decision.refuse}
              />
            </View>
            <View className="flex-1">
              <Button
                fullWidth
                tone="primary"
                label={proposal.isNew ? gt`Turn on` : gt`Apply the changes`}
                loading={decision.busy === "accept"}
                disabled={isBusy || isAway || isChecking || lacksService || held !== null}
                onPress={decision.accept}
              />
            </View>
          </>
        )}
      </PageFoot>
    </>
  );
}

function OpenedProposal({ params }: { readonly params: AutomationParams }) {
  const gt = useGT();
  const environmentId = EnvironmentId.make(params.environmentId);
  const machine = useEnvironmentAutomations(environmentId);
  const { end, failed, hasEnded, hasMoved, opened, reload, settle } = useProposal(params);
  /** This screen is deciding: what ends here is no news to it. */
  const [deciding, setDeciding] = useState(false);
  const { name } = useProposer(environmentId, opened?.botId ?? end?.botId ?? null);
  const navigation = useNavigation();
  const { automationId } = params;
  const body = ((): ReactNode => {
    if (hasEnded && !deciding) {
      if (end?.outcome === "applied" || end?.outcome === "kept") {
        return (
          <NdEmptyState
            action={{
              label: gt`See the automation`,
              onPress: () =>
                navigation.dispatch(
                  StackActions.replace("Automation", { environmentId, automationId }),
                ),
            }}
          >
            {gt`It was already decided: there is nothing left to approve.`}
          </NdEmptyState>
        );
      }
      return (
        <NdEmptyState>
          {end?.outcome === "refused"
            ? gt`What ${{ name }} prepared was refused.`
            : gt`${{ name }} took it back, or the automation it changes was deleted.`}
        </NdEmptyState>
      );
    }
    if (opened !== null) {
      return (
        <Review
          key={opened.stamp}
          environmentId={environmentId}
          proposal={opened}
          isAway={machine?.kind !== "listed" || machine.isAway}
          hasMoved={hasMoved && !deciding}
          onDeciding={setDeciding}
          onReload={reload}
          onSettled={settle}
        />
      );
    }
    return failed ? (
      <NdEmptyState action={{ label: gt`Try again`, onPress: reload }}>
        {gt`This proposal could not be read.`}
      </NdEmptyState>
    ) : (
      <View className="flex-1 items-center justify-center">
        <AppActivityIndicator />
      </View>
    );
  })();
  return (
    <RowFormSurface>
      <View className="flex-1 bg-nd-canvas">
        <AppBar
          title={opened?.name ?? gt`A proposal`}
          subtitle={machine?.label ?? null}
          onBack={() => {
            if (navigation.canGoBack()) navigation.goBack();
          }}
        />
        {body}
      </View>
    </RowFormSurface>
  );
}

/** What a bot prepared, a new automation or a change to one, for its owner to decide on. */
export function AutomationProposalPage({ route }: StaticScreenProps<AutomationParams>) {
  const { automationId, environmentId } = route.params;
  return <OpenedProposal key={`${environmentId}/${automationId}`} params={route.params} />;
}
