import IconBolt from "@tabler/icons-react-native/IconBolt";
import IconCode from "@tabler/icons-react-native/IconCode";
import IconGitBranch from "@tabler/icons-react-native/IconGitBranch";
import IconGitPullRequest from "@tabler/icons-react-native/IconGitPullRequest";
import IconHandStop from "@tabler/icons-react-native/IconHandStop";
import IconHourglass from "@tabler/icons-react-native/IconHourglass";
import IconInbox from "@tabler/icons-react-native/IconInbox";
import IconSend from "@tabler/icons-react-native/IconSend";
import IconTicket from "@tabler/icons-react-native/IconTicket";
import type { Icon } from "@tabler/icons-react-native/types";
import {
  type OwnRights,
  startSettings,
  stepSettings,
} from "@yunoo/client-runtime/automation-review";
import { type CanvasNode, canvasTree } from "@yunoo/client-runtime/automation-tree";
import {
  type AutomationBranch,
  type AutomationGraph,
  type AutomationProjectServices,
  type AutomationStep,
} from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { BotFace } from "../../components/BotFace";
import { AutomationIcon, serviceName } from "../../features/automations/AutomationIcon";
import { useSettingText } from "../../features/automations/automationReviewText";
import {
  botOf,
  isBotGone,
  type StepBots,
  useDuration,
  useProjectAt,
  useStepName,
  useValueText,
} from "../../features/automations/automationStepText";
import { useWithheldText } from "../../features/automations/automationText";
import { useTriggerText } from "../../features/automations/automationTriggerText";
import { cn } from "../../lib/cn";
import { ND } from "../metrics";
import { NdSectionTitle } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { NdText } from "../NdText";
import { shownPath } from "./step-path";

type Services = AutomationProjectServices | undefined;
const EMPTY: AutomationGraph = { trigger: null, steps: [], links: [] };

const STEP_ICONS: Readonly<Record<string, Icon>> = {
  condition: IconGitBranch,
  wait: IconHourglass,
  notify: IconInbox,
  approval: IconHandStop,
  workflow: IconCode,
  issue: IconTicket,
  prompt: IconSend,
  pullRequest: IconGitPullRequest,
};

/** The kind of a step in a word or two, over what it does: "If", "A link is broken". */
export function useStepLines(graph: AutomationGraph, services: Services, bots: StepBots) {
  const gt = useGT();
  const triggerText = useTriggerText(bots.environmentId, services);
  const stepName = useStepName(bots);
  const valueText = useValueText(graph, (name) => `[${name}]`);
  const settingText = useSettingText(EMPTY, graph, bots);
  const duration = useDuration();
  const projectAt = useProjectAt(bots.environmentId);
  const withheld = useWithheldText();
  const serviceOf = (step: AutomationStep) => {
    if (step.type !== "issue" && step.type !== "pullRequest") return undefined;
    const known = services?.[projectAt(step.project)?.id ?? step.project ?? ""];
    return (step.type === "issue" ? known?.issues : known?.pullRequests) ?? undefined;
  };
  const linesOf = (step: AutomationStep): { readonly kind: string; readonly text: string } => {
    const title = step.title.trim();
    switch (step.type) {
      case "bot":
      case "prompt": {
        const bot = botOf(bots, step)?.bot.name;
        const kind =
          bot ??
          (isBotGone(bots, step)
            ? gt`Deleted bot`
            : step.type === "bot" || step.bot !== undefined
              ? gt`A bot`
              : gt`Prompt`);
        const does = step.type === "bot" ? valueText(step.brief) : (step.threadTitle ?? "");
        return { kind, text: (title === kind ? "" : title) || does || stepName(step) };
      }
      case "condition": {
        const rules = settingText("condition", { name: "rules", before: null, after: step.rules });
        const said = rules.change?.kind === "value" ? rules.change.after : null;
        return {
          kind: gt({ context: "a step that chooses a path" })`If`,
          text: title || (said ?? stepName(step)),
        };
      }
      case "approval":
        return {
          kind: gt`Your approval`,
          text: title || valueText(step.question) || stepName(step),
        };
      case "notify":
        return {
          kind: gt`Message to you`,
          text: title || valueText(step.message) || stepName(step),
        };
      case "wait":
        return {
          kind: gt({ context: "a step that waits" })`Wait`,
          text: title || duration(step.duration?.amount ?? 1, step.duration?.unit ?? "hours"),
        };
      case "workflow":
        return { kind: gt`Workflow`, text: title || (step.workflow ?? stepName(step)) };
      case "issue":
      case "pullRequest": {
        const service = serviceOf(step);
        return {
          kind:
            service !== undefined
              ? serviceName(service)
              : step.type === "issue"
                ? gt`Issue`
                : gt`Pull request`,
          text: stepName(step),
        };
      }
      default:
        return {
          kind: gt`A step of a newer version`,
          text: title || gt`Update this app to read it`,
        };
    }
  };
  const start = triggerText(graph.trigger);
  return {
    serviceOf,
    start: {
      service: start.service,
      kind: gt({ context: "what starts an automation" })`When`,
      text: start.name,
      /** The service and the project it watches: what tells two alike apart. */
      where:
        graph.trigger?.type === "issueOpened" ||
        graph.trigger?.type === "issueChanged" ||
        graph.trigger?.type === "pullRequestOpened"
          ? start.line
          : "",
    },
    step: (step: AutomationStep) => {
      const { kind, text } = linesOf(step);
      return { kind, text: withheld(text) };
    },
  };
}

type StepLines = ReturnType<typeof useStepLines>;

/** A step's face: its bot, the logo of its service, or the icon of its kind on a soft disc. */
function StepFace(props: {
  readonly step: AutomationStep | null;
  readonly graph: AutomationGraph;
  readonly lines: StepLines;
  readonly bots: StepBots;
}) {
  const { color } = useResolveClassNames("text-nd-muted");
  const { bots, graph, lines, step } = props;
  const size = ND.headerFace;
  const named = step === null ? undefined : botOf(bots, step);
  if (named !== undefined) {
    return (
      <BotFace
        environmentId={named.environmentId}
        bot={named.bot}
        mood="idle"
        size={size}
        smallBadge
      />
    );
  }
  const service = step === null ? lines.start.service : lines.serviceOf(step);
  const StepIcon = STEP_ICONS[step?.type ?? ""] ?? IconBolt;
  return (
    <View
      className="items-center justify-center rounded-full bg-nd-bubble"
      style={{ width: size, height: size }}
    >
      {step === null || service !== undefined ? (
        <AutomationIcon trigger={graph.trigger?.type ?? "manual"} service={service} />
      ) : (
        <StepIcon size={ND.icon} color={color} strokeWidth={ND.iconStroke} />
      )}
    </View>
  );
}

function AnswerPill(props: {
  readonly label: string;
  readonly selected: boolean;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      className={cn(
        "items-center justify-center rounded-full px-7 active:opacity-55",
        props.selected && "bg-nd-fill",
      )}
      style={{ minHeight: ND.touch, minWidth: 88 }}
    >
      <NdText
        weight={props.selected ? "semibold" : "regular"}
        className={props.selected ? "text-nd-fill-text" : "text-nd-muted"}
      >
        {props.label}
      </NdText>
    </Pressable>
  );
}

const Rail = (props: { readonly grows?: boolean }) => (
  <View
    className="bg-nd-fill"
    style={{
      width: 2,
      minHeight: 24,
      marginVertical: 6,
      borderRadius: 1,
      flexGrow: props.grows ? 1 : 0,
    }}
  />
);

/** What a proposal does to a step, said beside its kind. */
export type StepNote = (id: string) => string | null;

function StepLine(props: {
  readonly node: CanvasNode;
  readonly answer: AutomationBranch | null;
  readonly isLast: boolean;
  readonly graph: AutomationGraph;
  readonly lines: StepLines;
  readonly bots: StepBots;
  readonly note: string | null;
  readonly onOpen: () => void;
  readonly onAnswer: (answer: AutomationBranch) => void;
}) {
  const gt = useGT();
  const { answer, lines, node, note } = props;
  const { step } = node;
  const { kind, text } = step === null ? lines.start : lines.step(step);
  const where = step === null ? lines.start.where : "";
  return (
    <View className="flex-row" style={{ gap: 14, paddingHorizontal: ND.gutter }}>
      <View className="items-center" style={{ width: ND.headerFace }}>
        <StepFace step={step} graph={props.graph} lines={lines} bots={props.bots} />
        {props.isLast ? null : <Rail grows />}
      </View>
      <View className="min-w-0 flex-1" style={{ paddingBottom: props.isLast ? 0 : 12 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityHint={gt`Shows its settings`}
          onPress={props.onOpen}
          className="justify-center active:opacity-55"
          style={{ minHeight: ND.headerFace }}
        >
          <NdText size="note" className="text-nd-muted">
            {note === null ? kind : `${kind} · ${note}`}
          </NdText>
          <NdText numberOfLines={4}>{text}</NdText>
          {where === "" ? null : (
            <NdText size="secondary" className="text-nd-muted">
              {where}
            </NdText>
          )}
        </Pressable>
        {answer === null ? null : (
          <View
            accessibilityRole="tablist"
            className="flex-row"
            style={{ marginLeft: -14, marginTop: 4 }}
          >
            {(["yes", "no"] as const).map((each) => (
              <AnswerPill
                key={each}
                label={each === "yes" ? gt`Yes` : gt`No`}
                accessibilityLabel={
                  each === "yes"
                    ? gt`After a “Yes” to “${{ name: text }}”`
                    : gt`After a “No” to “${{ name: text }}”`
                }
                selected={answer === each}
                onPress={() => props.onAnswer(each)}
              />
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

/** Every setting of a step or of what starts it, each with its value whole. */
function StepSheet(props: {
  readonly graph: AutomationGraph;
  readonly open: boolean;
  /** The step, null for what starts it; undefined before one was touched. */
  readonly step: AutomationStep | null | undefined;
  readonly lines: StepLines;
  readonly bots: StepBots;
  readonly ownRights: OwnRights;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { bots, graph, lines, step } = props;
  const settingText = useSettingText(EMPTY, graph, bots);
  const settings = step
    ? stepSettings(step, graph, props.ownRights)
    : step === null && graph.trigger !== null
      ? startSettings(graph.trigger)
      : [];
  const about = step ? lines.step(step) : lines.start;
  return (
    <NdSheet open={props.open} onClose={props.onClose} title={about.kind}>
      <View style={{ gap: 16, paddingHorizontal: ND.gutter }}>
        <NdText selectable>{about.text}</NdText>
        {settings.map((setting) => {
          const { change, label } = settingText((step ?? graph.trigger)?.type ?? "", setting);
          const value = change?.kind === "value" ? change.after : null;
          return (
            <View key={setting.name}>
              <NdText size="secondary" className="text-nd-muted">
                {label}
              </NdText>
              <NdText
                selectable
                className={change?.kind === "value" && change.warns ? "text-nd-attention" : ""}
              >
                {value ?? gt({ context: "a setting left empty" })`none`}
              </NdText>
            </View>
          );
        })}
      </View>
    </NdSheet>
  );
}

/** An automation read top to bottom, one step a line; a touched step shows its settings. */
export function AutomationSteps(props: {
  readonly graph: AutomationGraph;
  readonly services: Services;
  readonly bots: StepBots;
  readonly ownRights: OwnRights;
  readonly noteOf?: StepNote;
}) {
  const gt = useGT();
  const { bots, graph } = props;
  const lines = useStepLines(graph, props.services, bots);
  const [answers, setAnswers] = useState<ReadonlyMap<string, AutomationBranch>>(new Map());
  // The step stays while the sheet closes: it is drawn until it has left the screen.
  const [opened, setOpened] = useState<AutomationStep | null | undefined>();
  const [isOpen, setIsOpen] = useState(false);
  const { loose, root } = canvasTree(graph);
  const path = (from: CanvasNode) => {
    const { joins, stops } = shownPath(from, answers);
    const last = stops.at(-1);
    return (
      <View key={from.id} style={{ paddingTop: 8 }}>
        {stops.map(({ answer, node }) => (
          <StepLine
            key={node.id}
            node={node}
            answer={answer}
            isLast={node === last?.node}
            graph={graph}
            lines={lines}
            bots={bots}
            note={props.noteOf?.(node.id) ?? null}
            onOpen={() => {
              setOpened(node.step);
              setIsOpen(true);
            }}
            onAnswer={(each) => setAnswers((now) => new Map(now).set(node.id, each))}
          />
        ))}
        {joins === null && (last?.answer ?? null) === null ? null : (
          <NdText
            size="secondary"
            className="text-nd-muted"
            style={{
              paddingLeft: ND.gutter + ND.headerFace + 14,
              paddingRight: ND.gutter,
              paddingTop: 4,
            }}
          >
            {joins === null
              ? gt`Then it is over.`
              : gt`Goes on with “${{ name: lines.step(joins).text }}”`}
          </NdText>
        )}
      </View>
    );
  };
  return (
    <>
      {path(root)}
      {loose.length === 0 ? null : (
        <View>
          <NdSectionTitle>{gt`Nothing leads to these steps`}</NdSectionTitle>
          {loose.map(path)}
        </View>
      )}
      <StepSheet
        open={isOpen}
        graph={graph}
        step={opened}
        lines={lines}
        bots={bots}
        ownRights={props.ownRights}
        onClose={() => setIsOpen(false)}
      />
    </>
  );
}
