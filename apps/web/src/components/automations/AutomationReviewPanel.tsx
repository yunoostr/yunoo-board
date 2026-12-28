import { Link } from "@tanstack/react-router";
import {
  AUTOMATION_TRIGGER_ID,
  automationEmptyInfos,
  type AutomationGraph,
  type AutomationProposal,
  type AutomationTryStep,
  type EnvironmentId,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { GitBranchIcon, Settings2Icon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { StillBotAvatar } from "../bots/BotAvatar";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { AnyBot, botOf, BotThreadLink, ownRightsIn, type StepBots } from "./AutomationBotStep";
import { CallKey } from "./AutomationCallTrigger";
import { SIDE_PANEL } from "./HistoryPages";
import type { Place } from "./automationCanvas.logic";
import {
  type GraphChange,
  type ReviewedChange,
  type SettingChange,
  unseenSettings,
} from "./automationReview.logic";
import { type SettingText, useSettingText } from "./automationReviewText";
import { useEmptyInfoText, useProblemText } from "./AutomationStepPanel";
import {
  servicePresentation,
  type StepText,
  useProjectAt,
  useServicesAt,
  useStepText,
} from "./automationStepText";
import { useSilentText, useTrySaid, useTryText } from "./automationTryText";
import { useWhen } from "./automationWhen";
import { connectionSettings, useServiceConnections } from "./serviceConnection";
import { useWithheldText } from "./withheldText";

type Services = Parameters<typeof useStepText>[0]["services"];

/** The bot that prepared a proposal; any bot once it was deleted. */
export function ProposalBot(props: {
  readonly bots: StepBots;
  readonly botId: AutomationProposal["botId"];
  readonly size: number;
}) {
  const bot = props.bots.list.find((each) => each.id === props.botId);
  return bot === undefined ? (
    <AnyBot size={props.size} />
  ) : (
    <StillBotAvatar environmentId={props.bots.environmentId} bot={bot} size={props.size} />
  );
}

export function useProposalBotName(bots: StepBots, botId: AutomationProposal["botId"] | null) {
  const gt = useGT();
  return bots.list.find((each) => each.id === botId)?.name ?? gt`A bot`;
}

export function Section(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={props.title} className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-muted-foreground">{props.title}</h3>
      {props.children}
    </section>
  );
}

const ROWS = "flex flex-col divide-y";

/** A name on the left, what is said of it on the right. */
function Row(props: { readonly name: string; readonly children: ReactNode }) {
  return (
    <li className="flex items-start gap-3 py-2.5 text-sm">
      <span className="w-2/5 shrink-0 text-muted-foreground wrap-anywhere">{props.name}</span>
      <div className="min-w-0 flex-1 wrap-anywhere">{props.children}</div>
    </li>
  );
}

/** What a setting was and is, the words put in or taken out in colour. */
function SettingLine({
  label,
  change,
  isPlain,
}: SettingText & {
  /** Nothing is compared: a value has no colour to say that it is new. */
  readonly isPlain: boolean;
}) {
  const gt = useGT();
  if (change === null) return gt`${{ label }}: changed, with the same words`;
  const added = cn("whitespace-pre-wrap", isPlain ? "text-foreground" : "text-success-foreground");
  const removed = "text-destructive-foreground whitespace-pre-wrap";
  if (change.kind === "value") {
    const now = cn(added, change.warns && "font-medium text-warning-foreground");
    return change.before === null ? (
      <>
        {gt`${{ label }}:`} <span className={now}>{change.after ?? gt`none`}</span>
      </>
    ) : (
      <>
        {gt`${{ label }}:`} <span className={removed}>{change.before}</span>
        <span aria-hidden> → </span>
        <span className="sr-only">{gt`becomes`} </span>
        <span className={now}>{change.after ?? gt`none`}</span>
      </>
    );
  }
  return (
    <>
      {change.removed === "" ? null : (
        <span className="block">
          {gt`${{ label }} loses:`}{" "}
          <span className={removed}>{gt`“${{ text: change.removed }}”`}</span>
        </span>
      )}
      {change.added === "" ? null : (
        <span className="block">
          {gt`${{ label }} gains:`} <span className={added}>{gt`“${{ text: change.added }}”`}</span>
        </span>
      )}
    </>
  );
}

const SIGNS = {
  added: { sign: "+", look: "text-success-foreground" },
  changed: { sign: "~", look: "text-info-foreground" },
  removed: { sign: "−", look: "text-destructive-foreground" },
} as const;

/** One thing that changes; a click opens its step, when the canvas has it. */
function ChangeRow(props: {
  /** Null where nothing is compared: the row tells what is, not what changes. */
  readonly kind: keyof typeof SIGNS | null;
  readonly look: Pick<StepText, "Icon" | "logo" | "name">;
  readonly face?: ReactNode;
  readonly children?: ReactNode;
  readonly onOpen: (() => void) | null;
}) {
  const gt = useGT();
  const word =
    props.kind === "added" ? gt`Added` : props.kind === "changed" ? gt`Changed` : gt`Taken out`;
  const inside = (
    <>
      {props.kind === null ? null : (
        <>
          <span aria-hidden className={cn("w-3 shrink-0 text-center", SIGNS[props.kind].look)}>
            {SIGNS[props.kind].sign}
          </span>
          <span className="sr-only">{word}</span>
        </>
      )}
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center [&_svg]:size-4",
          !props.look.logo && "text-muted-foreground",
        )}
      >
        {props.face ?? <props.look.Icon />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere">
        <span className="font-medium">{props.look.name}</span>
        {props.children}
      </span>
    </>
  );
  const row = "flex w-full items-start gap-3 py-2.5 text-left text-sm";
  return (
    <li>
      {props.onOpen === null ? (
        <div className={row}>{inside}</div>
      ) : (
        <button
          type="button"
          className={cn(
            row,
            "rounded-md hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          )}
          onClick={props.onOpen}
        >
          {inside}
        </button>
      )}
    </li>
  );
}

/** What changes between two graphs, a row for each step. */
export function Changes(props: {
  readonly changes: ReadonlyArray<GraphChange>;
  readonly before: AutomationGraph;
  readonly after: AutomationGraph;
  readonly services: Services;
  readonly bots: StepBots;
  /** The steps of the canvas, which a row opens. */
  readonly shown: AutomationGraph;
  /** Null where there is no canvas to open them on. */
  readonly onSelect: ((id: string) => void) | null;
  /** `after` is told whole, as nothing was there before: no row says it was added. */
  readonly isWhole?: boolean;
}) {
  const gt = useGT();
  const { before, after, bots, onSelect, services, shown } = props;
  const opens = (id: string) => (onSelect === null ? null : () => onSelect(id));
  const known = services === undefined ? {} : { services };
  const was = useStepText(known, before, bots);
  const is = useStepText(known, after, bots);
  const settingText = useSettingText(before, after, bots);
  const plain = (Icon: StepText["Icon"], name: string) => ({ Icon, logo: false, name });
  const lines = (type: string, settings: ReadonlyArray<SettingChange>) =>
    settings.map((setting) => (
      <span key={setting.name} className="block text-muted-foreground">
        <SettingLine {...settingText(type, setting)} isPlain={props.isWhole === true} />
      </span>
    ));
  const nameOf = (id: string) => {
    const step = after.steps.find((each) => each.id === id);
    return step === undefined ? is.trigger(after.trigger).name : is.step(step).name;
  };
  const alsoAfter = ({ branch, from }: Place) =>
    branch === undefined
      ? gt`Also runs after “${{ name: nameOf(from) }}”`
      : branch === "yes"
        ? gt`Also runs after a “Yes” to “${{ name: nameOf(from) }}”`
        : gt`Also runs after a “No” to “${{ name: nameOf(from) }}”`;
  return (
    <ul className={ROWS}>
      {props.changes.map((change) => {
        switch (change.kind) {
          case "added":
          case "changed":
          case "removed": {
            const { step } = change;
            const text = (change.kind === "removed" ? was : is).step(step);
            const bot =
              step.type === "bot" && step.environment === undefined ? botOf(bots, step) : undefined;
            return (
              <ChangeRow
                key={`${change.kind}:${step.id}`}
                kind={props.isWhole === true ? null : change.kind}
                look={text}
                {...(bot === undefined
                  ? {}
                  : {
                      face: (
                        <StillBotAvatar environmentId={bots.environmentId} bot={bot} size={16} />
                      ),
                    })}
                onOpen={
                  change.kind !== "removed" && shown.steps.some((each) => each.id === step.id)
                    ? opens(step.id)
                    : null
                }
              >
                {change.kind === "changed" ? (
                  lines(step.type, change.settings)
                ) : change.kind === "added" && step.type === "condition" ? null : (
                  <span className="block text-muted-foreground">{text.line}</span>
                )}
                {/* The rules of a condition say what its card sums up. */}
                {change.kind === "added" ? lines(step.type, change.unseen) : null}
                {change.kind !== "added"
                  ? null
                  : change.alsoAfter?.map((place) => (
                      <span key={`${place.from}:${place.branch ?? ""}`} className="block">
                        {alsoAfter(place)}
                      </span>
                    ))}
              </ChangeRow>
            );
          }
          case "start": {
            const text = is.trigger(change.start);
            return (
              <ChangeRow
                key="start"
                kind={props.isWhole === true ? null : "changed"}
                look={text}
                onOpen={opens(AUTOMATION_TRIGGER_ID)}
              >
                {change.isOther ? (
                  <span className="block text-muted-foreground">
                    {props.isWhole === true
                      ? text.line
                      : before.trigger === null
                        ? gt`What starts it`
                        : gt`What starts it, in place of “${{ name: was.trigger(before.trigger).name }}”`}
                  </span>
                ) : null}
                {lines(change.start?.type ?? "", change.settings)}
              </ChangeRow>
            );
          }
          case "path": {
            const { place, to } = change;
            const name = nameOf(place.from);
            return (
              <ChangeRow
                key={`path:${place.from}:${place.branch ?? ""}`}
                kind={props.isWhole === true ? null : "changed"}
                look={plain(
                  GitBranchIcon,
                  place.branch === undefined
                    ? gt`After “${{ name }}”`
                    : place.branch === "yes"
                      ? gt`After a “Yes” to “${{ name }}”`
                      : gt`After a “No” to “${{ name }}”`,
                )}
                onOpen={opens(place.from)}
              >
                <span className="block text-muted-foreground">
                  {to.length === 0
                    ? gt`No other step it had comes next`
                    : gt`Goes on with “${{ name: to.map((step) => is.step(step).name).join("”, “") }}”`}
                </span>
              </ChangeRow>
            );
          }
          case "whole":
            return (
              <ChangeRow
                key={`whole:${change.setting.name}`}
                kind={props.isWhole === true ? null : "changed"}
                look={plain(Settings2Icon, gt`The whole automation`)}
                onOpen={null}
              >
                {lines("", [change.setting])}
              </ChangeRow>
            );
        }
      })}
    </ul>
  );
}

/** The services its start and its steps go through, once each, with a project that uses each. */
const servicesOf = (
  graph: AutomationGraph,
  servicesAt: ReturnType<typeof useServicesAt>,
  projectAt: ReturnType<typeof useProjectAt>,
) => {
  const used = new Map<string, string>();
  const add = (named: string | undefined, kind: "issues" | "pullRequests") => {
    const project = projectAt(named)?.id ?? named;
    const service = servicesAt(named)?.[kind];
    if (project !== undefined && service !== undefined && service !== null && !used.has(service)) {
      used.set(service, project);
    }
  };
  const { trigger } = graph;
  if (trigger?.type === "issueOpened" || trigger?.type === "issueChanged") {
    add(trigger.project, "issues");
  }
  if (trigger?.type === "pullRequestOpened") add(trigger.project, "pullRequests");
  for (const step of graph.steps) {
    if (step.type === "issue") add(step.project, "issues");
    if (step.type === "pullRequest") add(step.project, "pullRequests");
  }
  return [...used].map(([service, project]) => ({ service, project }));
};

/** What a proposal lacks to run, and the accounts it goes through. */
export function useProposalNeeds(
  environmentId: EnvironmentId,
  proposal: AutomationProposal,
  services: Services,
) {
  const problemText = useProblemText();
  const used = servicesOf(
    proposal.graph,
    useServicesAt(environmentId, services),
    useProjectAt(environmentId),
  );
  const connections = useServiceConnections(environmentId, used);
  return {
    accounts: used
      .map((each, index) => ({ ...each, connection: connections[index] ?? "checking" }))
      // A change says only what is missing: the rest was there before it.
      .filter(({ connection }) => proposal.isNew || connection === "disconnected"),
    /** Each said once. */
    problems: [
      ...new Map(
        proposal.problems.map((problem) => [`${problem.step}:${problemText(problem)}`, problem]),
      ).values(),
    ],
  };
}

/** What will be empty at each run, by step: said before it is accepted, and never in its way. */
export function EmptyInfos(props: {
  readonly graph: AutomationGraph;
  readonly nameOf: (id: string) => string;
  /** Opens a step; absent where there is no canvas. */
  readonly onSelect?: (id: string) => void;
}) {
  const gt = useGT();
  const emptyText = useEmptyInfoText();
  const { graph, nameOf, onSelect } = props;
  const empty = automationEmptyInfos(graph);
  if (empty.length === 0) return null;
  return (
    <Section title={gt`What will be empty`}>
      <ul className={ROWS}>
        {empty.map(({ step, paths }) => (
          <Row key={step} name={nameOf(step)}>
            {onSelect === undefined ? (
              <span className="text-warning-foreground">
                {emptyText.says(graph.trigger, paths)}
              </span>
            ) : (
              <button
                type="button"
                className="rounded-md text-left text-warning-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => onSelect(step)}
              >
                {emptyText.says(graph.trigger, paths)}
              </button>
            )}
          </Row>
        ))}
      </ul>
    </Section>
  );
}

export interface ReviewPanelProps {
  readonly environmentId: EnvironmentId;
  readonly proposal: AutomationProposal;
  /** What it changes; null for a new automation. */
  readonly change: ReviewedChange | null;
  readonly services: Services;
  readonly bots: StepBots;
  /** Whether this device may decide. */
  readonly mayWrite: boolean;
  readonly busy: boolean;
  /** It was accepted, and is being applied. */
  readonly applying: boolean;
  /** Why it cannot be applied as it is on screen, with what to do about it; null when it can. */
  readonly held: ReactNode;
  /** Why the last answer was not taken. */
  readonly error: string | null;
  readonly onSelect: (id: string) => void;
  readonly onAccept: () => void;
  readonly onRefuse: () => void;
  /** Something it needed was given: what it lacks is asked again. */
  readonly onSettled: () => void;
  readonly onClose: () => void;
}

/** What a bot prepared, beside its canvas: its words, what changes, its try, what it needs. */
export function AutomationReviewPanel(props: ReviewPanelProps) {
  const gt = useGT();
  const when = useWhen();
  const withheld = useWithheldText();
  const problemText = useProblemText();
  const { bots, change, environmentId, proposal, services } = props;
  const { automation, graph, lastTry } = proposal;
  const name = useProposalBotName(bots, proposal.botId);
  const text = useStepText(services === undefined ? {} : { services }, graph, bots);
  const stepName = (id: string) => {
    const step = graph.steps.find((each) => each.id === id);
    return step === undefined ? text.trigger(graph.trigger).name : text.step(step).name;
  };
  const tryText = useTryText(stepName);
  const trySaid = useTrySaid();
  const silentText = useSilentText();
  const { accounts: needs, problems } = useProposalNeeds(environmentId, proposal, services);
  const thread = proposal.threadId === null ? null : { environmentId, threadId: proposal.threadId };
  const needsKey = automation !== null && problems.some(({ code }) => code === "missingKey");
  const unseen = proposal.isNew ? unseenSettings(graph, ownRightsIn(bots)) : [];
  const silent = lastTry === null ? null : silentText(lastTry.result);
  const triedRow = (tried: AutomationTryStep) => {
    const step = graph.steps.find((each) => each.id === tried.step) ?? null;
    const said = trySaid(tried);
    const line = tryText(step, tried, lastTry?.result.on ?? null);
    const isWritten = tried.outcome === "held" || step?.type === "bot";
    return (
      <Row key={tried.step} name={stepName(tried.step)}>
        <span className={cn(tried.outcome === "failed" && "text-warning-foreground")}>
          {line !== null
            ? withheld(line)
            : step === null
              ? text.trigger(graph.trigger).line
              : gt`Done`}
        </span>
        {said === null ? null : <span className="block text-muted-foreground">{said}</span>}
        {[...(isWritten ? [tried.text] : []), tried.body]
          .filter((words) => words !== undefined && words.trim() !== "")
          .map((words) => (
            <p
              key={words}
              className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap text-muted-foreground"
            >
              {withheld(words ?? "")}
            </p>
          ))}
      </Row>
    );
  };
  // Started by nothing it read, its start has nothing to say.
  const triedSteps = (lastTry?.result.steps ?? []).filter(
    (tried) =>
      tried.step !== AUTOMATION_TRIGGER_ID ||
      tried.outcome !== "read" ||
      lastTry?.result.on !== null,
  );
  // What a "no" leads to, but for what the way of a "yes" shows already.
  const refused = (lastTry?.result.refusals ?? [])
    .map(({ step, steps }) => ({
      step,
      steps: steps.filter(
        (each) => !lastTry?.result.steps.some((shown) => shown.step === each.step),
      ),
    }))
    .filter(({ steps }) => steps.length > 0);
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
  const rows = { services, bots, shown: graph, onSelect: props.onSelect };
  return (
    <aside
      aria-label={proposal.isNew ? gt`${{ name }}'s draft` : gt`${{ name }} proposes a change`}
      className={SIDE_PANEL}
    >
      <header className="flex items-start gap-3 px-5 pt-4 pb-2">
        <ProposalBot bots={bots} botId={proposal.botId} size={40} />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold wrap-anywhere">
            {proposal.isNew ? gt`${{ name }}'s draft` : gt`${{ name }} proposes a change`}
          </h2>
          <p className="text-sm text-muted-foreground">
            {proposal.isNew
              ? gt`Prepared in its thread ${{ when: when.past(proposal.updatedAt) }}`
              : gt`Nothing changes before you agree`}
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={gt`Close`} onClick={props.onClose}>
          <XIcon />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-5 pt-3 pb-6">
        {proposal.message === null && thread === null ? null : (
          <Section title={gt`Its message`}>
            {proposal.message === null ? null : (
              <p className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
                {withheld(proposal.message)}
              </p>
            )}
            {thread === null ? null : (
              <BotThreadLink thread={thread} className="self-start text-muted-foreground">
                {gt`Reply to ${{ name }}`}
              </BotThreadLink>
            )}
          </Section>
        )}
        <EmptyInfos graph={graph} nameOf={stepName} onSelect={props.onSelect} />
        {change === null || automation === null || proposal.isStale ? null : (
          <Section title={gt`What changes`}>
            {byBot.length === 0 ? (
              <p className="text-sm">
                <T>Nothing: it is as your automation is already.</T>
              </p>
            ) : (
              <Changes {...rows} changes={byBot} before={automation.draft.graph} after={graph} />
            )}
          </Section>
        )}
        {change === null ||
        automation === null ||
        automation.published === null ||
        proposal.isStale ||
        change.byOwner.length === 0 ? null : (
          <Section title={gt`Your own changes, not applied yet`}>
            <p className="text-sm text-muted-foreground">
              <T>Applying this proposal makes them run too.</T>
            </p>
            <Changes
              {...rows}
              changes={change.byOwner}
              before={automation.published}
              after={automation.draft.graph}
            />
          </Section>
        )}
        {unseen.length === 0 ? null : (
          <Section title={gt`What the canvas does not show`}>
            <Changes
              {...rows}
              changes={unseen}
              before={{ trigger: null, steps: [], links: [] }}
              after={graph}
            />
          </Section>
        )}
        <Section
          title={
            lastTry === null || lastTry.result.on === null
              ? gt`Its try`
              : gt`Its try, on ${{ item: lastTry.result.on }}`
          }
        >
          {lastTry === null ? (
            <p className="text-sm">
              <T>It was not tried.</T>
            </p>
          ) : (
            <>
              {lastTry.result.items !== undefined && lastTry.result.on === null ? (
                <p className="text-sm">
                  <T>No issue or pull request suits what starts it yet.</T>
                </p>
              ) : (
                <>
                  <ul className={ROWS}>{triedSteps.map(triedRow)}</ul>
                  {refused.map(({ step, steps }) => (
                    <div key={step} className="flex flex-col">
                      <p className="text-sm font-medium">
                        {gt`If you say no to “${{ name: stepName(step) }}”:`}
                      </p>
                      <ul className={ROWS}>{steps.map(triedRow)}</ul>
                    </div>
                  ))}
                </>
              )}
              {silent === null ? null : <p className="text-sm text-warning-foreground">{silent}</p>}
              <p className="text-sm text-muted-foreground">
                {gt`Tried ${{ when: when.past(lastTry.at) }}. Nothing was written: it was a try.`}
              </p>
            </>
          )}
        </Section>
        {needs.length === 0 && problems.length === 0 ? null : (
          <Section title={gt`What it needs`}>
            <ul className={ROWS}>
              {needs.map(({ service, connection }) => {
                const { providerName, Icon } = servicePresentation(service);
                return (
                  <Row key={service} name={providerName}>
                    <span className="flex flex-wrap items-center gap-2">
                      <span aria-hidden className="flex shrink-0 [&_svg]:size-4">
                        <Icon />
                      </span>
                      <span
                        className={cn(connection === "disconnected" && "text-warning-foreground")}
                      >
                        {connection === "connected"
                          ? gt`Connected`
                          : connection === "disconnected"
                            ? gt`Not connected`
                            : connection === "checking"
                              ? gt`Checking…`
                              : gt`Not known for now`}
                      </span>
                      {connection === "disconnected" ? (
                        <Button
                          variant="outline"
                          size="xs"
                          render={<Link {...connectionSettings(environmentId, service)} />}
                        >
                          <T>Connect</T>
                        </Button>
                      ) : null}
                    </span>
                  </Row>
                );
              })}
              {problems.map((problem) => (
                <Row
                  key={`${problem.step}:${problem.code}:${problem.detail ?? ""}`}
                  name={problem.step === "" ? gt`The whole automation` : stepName(problem.step)}
                >
                  <button
                    type="button"
                    className="rounded-md text-left text-warning-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={() => props.onSelect(problem.step)}
                  >
                    {problemText(problem)}
                  </button>
                </Row>
              ))}
            </ul>
            {needsKey && props.mayWrite ? (
              <CallKey environmentId={environmentId} id={automation.id} onSaved={props.onSettled} />
            ) : null}
          </Section>
        )}
      </div>
      <footer className="flex flex-col gap-3 border-t px-5 py-4">
        {props.held === null ? null : <div className="text-sm">{props.held}</div>}
        {props.error === null ? null : (
          <p
            role="alert"
            className="max-h-40 overflow-y-auto text-sm whitespace-pre-line text-destructive-foreground wrap-anywhere"
          >
            {props.error}
          </p>
        )}
        {!props.mayWrite ? (
          <p role="status" className="text-sm text-muted-foreground">
            <T>This device can look at automations, not change them.</T>
          </p>
        ) : (
          <>
            {automation === null || automation.enabled ? null : (
              <p className="text-sm text-muted-foreground">
                {automation.publishedVersion === null
                  ? gt`It is not turned on, and stays so once this is applied.`
                  : gt`It is paused, and stays so once this is applied.`}
              </p>
            )}
            <div className="flex items-center justify-between gap-3">
              <Button disabled={props.busy || props.held !== null} onClick={props.onAccept}>
                {props.applying ? <Spinner size="sm" /> : null}
                {proposal.isNew ? gt`Turn on` : gt`Apply the changes`}
              </Button>
              <Button variant="ghost" disabled={props.busy} onClick={props.onRefuse}>
                {proposal.isNew ? gt`Throw away` : gt`Refuse`}
              </Button>
            </div>
          </>
        )}
      </footer>
    </aside>
  );
}
