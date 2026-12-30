import type {
  GraphChange,
  OwnRights,
  SettingChange,
  ToldChain,
  ToldPath,
} from "@yunoo/client-runtime/automation-review";
import { wholeAutomation } from "@yunoo/client-runtime/automation-review";
import type { Place } from "@yunoo/client-runtime/automation-tree";
import {
  type AutomationGraph,
  type AutomationProjectServices,
  EMPTY_AUTOMATION_GRAPH,
} from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { type SettingText, useSettingText } from "../../features/automations/automationReviewText";
import type { StepBots } from "../../features/automations/automationStepText";
import { ND } from "../metrics";
import { NdText } from "../NdText";
import { useStepLines } from "./AutomationSteps";

interface TellProps {
  readonly before: AutomationGraph;
  readonly after: AutomationGraph;
  readonly services: AutomationProjectServices | undefined;
  readonly bots: StepBots;
  /** `after` is told whole, as nothing was there before: no row says it was added. */
  readonly isWhole?: boolean;
}

/** A step's name as the path shows it, by its id. */
export function useNameOf(
  graph: AutomationGraph,
  services: AutomationProjectServices | undefined,
  bots: StepBots,
) {
  const lines = useStepLines(graph, services, bots);
  return (id: string) => {
    const step = graph.steps.find((each) => each.id === id);
    return step === undefined ? lines.start.text : lines.step(step).text;
  };
}

/** What a setting was and is. Words say it, color only repeats it. */
function SettingLine({ label, change, isPlain }: SettingText & { readonly isPlain: boolean }) {
  const gt = useGT();
  const none = gt({ context: "a setting left empty" })`none`;
  const line = (text: string, tone = "text-nd-text") => (
    <NdText size="secondary" selectable className={tone}>
      {text}
    </NdText>
  );
  if (change === null) return line(gt`${{ label }}: changed, with the same words`);
  if (change.kind === "text") {
    return (
      <>
        {change.removed === ""
          ? null
          : line(gt`${{ label }} loses: “${{ text: change.removed }}”`, "text-nd-negative")}
        {change.added === ""
          ? null
          : line(gt`${{ label }} gains: “${{ text: change.added }}”`, "text-nd-positive")}
      </>
    );
  }
  const now = change.after ?? none;
  return line(
    isPlain || change.before === null
      ? gt`${{ label }}: ${{ value: now }}`
      : gt`${{ label }}: ${{ value: now }}, in place of ${{ before: change.before }}`,
    change.warns ? "text-nd-attention" : undefined,
  );
}

function Told(props: {
  readonly over: string | null;
  readonly name: string;
  readonly children?: ReactNode;
}) {
  return (
    <View style={{ gap: 3, paddingHorizontal: ND.gutter, paddingVertical: 8 }}>
      {props.over === null ? null : (
        <NdText size="note" className="text-nd-muted">
          {props.over}
        </NdText>
      )}
      <NdText>{props.name}</NdText>
      {props.children}
    </View>
  );
}

/** What changes between two graphs, a paragraph for each step: nothing of it goes unsaid. */
export function AutomationChanges(
  props: TellProps & { readonly changes: ReadonlyArray<GraphChange> },
) {
  const gt = useGT();
  const { after, before, bots, services } = props;
  const isWhole = props.isWhole === true;
  const was = useStepLines(before, services, bots);
  const is = useStepLines(after, services, bots);
  const nameOf = useNameOf(after, services, bots);
  const settingText = useSettingText(before, after, bots);
  const lines = (type: string, settings: ReadonlyArray<SettingChange>) =>
    settings.map((setting) => (
      <SettingLine key={setting.name} {...settingText(type, setting)} isPlain={isWhole} />
    ));
  const alsoAfter = ({ branch, from }: Place) =>
    branch === undefined
      ? gt`Also runs after “${{ name: nameOf(from) }}”`
      : branch === "yes"
        ? gt`Also runs after a “Yes” to “${{ name: nameOf(from) }}”`
        : gt`Also runs after a “No” to “${{ name: nameOf(from) }}”`;
  return props.changes.map((change) => {
    switch (change.kind) {
      case "added":
      case "changed":
      case "removed": {
        const { step } = change;
        const { kind, text } = (change.kind === "removed" ? was : is).step(step);
        const word =
          change.kind === "added"
            ? gt`Added`
            : change.kind === "changed"
              ? gt`Changed`
              : gt`Taken out`;
        return (
          <Told
            key={`${change.kind}:${step.id}`}
            over={isWhole ? kind : `${word} · ${kind}`}
            name={text}
          >
            {change.kind === "removed"
              ? null
              : lines(step.type, change.kind === "changed" ? change.settings : change.unseen)}
            {change.kind !== "added"
              ? null
              : change.alsoAfter?.map((place) => (
                  <NdText
                    key={`${place.from}:${place.branch ?? ""}`}
                    size="secondary"
                    className="text-nd-muted"
                  >
                    {alsoAfter(place)}
                  </NdText>
                ))}
          </Told>
        );
      }
      case "start":
        return (
          <Told
            key="start"
            over={isWhole ? is.start.kind : `${gt`Changed`} · ${is.start.kind}`}
            name={is.start.text}
          >
            {change.isOther && !isWhole && before.trigger !== null ? (
              <NdText size="secondary" className="text-nd-negative">
                {gt`What starts it, in place of “${{ name: was.start.text }}”`}
              </NdText>
            ) : null}
            {lines(change.start?.type ?? "", change.settings)}
          </Told>
        );
      case "path": {
        const { place, to } = change;
        const name = nameOf(place.from);
        return (
          <Told
            key={`path:${place.from}:${place.branch ?? ""}`}
            over={isWhole ? null : gt`Changed`}
            name={
              place.branch === undefined
                ? gt`After “${{ name }}”`
                : place.branch === "yes"
                  ? gt`After a “Yes” to “${{ name }}”`
                  : gt`After a “No” to “${{ name }}”`
            }
          >
            <NdText size="secondary" className="text-nd-muted">
              {to.length === 0
                ? gt`No other step it had comes next`
                : gt`Goes on with “${{ name: to.map((step) => is.step(step).text).join("”, “") }}”`}
            </NdText>
          </Told>
        );
      }
      case "whole":
        return (
          <Told
            key={`whole:${change.setting.name}`}
            over={isWhole ? null : gt`Changed`}
            name={gt`The whole automation`}
          >
            {lines("", [change.setting])}
          </Told>
        );
    }
  });
}

type ChainProps = Omit<TellProps, "before" | "isWhole"> & {
  readonly chain: ToldChain;
  readonly nameOf: (id: string) => string;
};

/** Steps in the order they run, those of each answer under that answer. */
function Chain({ chain, nameOf, ...shown }: ChainProps) {
  const gt = useGT();
  const nextOf = (path: ToldPath) =>
    path.kind === "chain" ? (
      <Chain {...shown} nameOf={nameOf} chain={path.chain} />
    ) : (
      <NdText
        size="secondary"
        className="text-nd-muted"
        style={{ paddingHorizontal: ND.gutter, paddingVertical: 4 }}
      >
        {path.kind === "joins"
          ? gt`Goes on with “${{ name: nameOf(path.step.id) }}”`
          : gt`It stops there.`}
      </NdText>
    );
  return (
    <>
      <AutomationChanges {...shown} before={EMPTY_AUTOMATION_GRAPH} changes={chain.rows} isWhole />
      {chain.next.map((path) => {
        const { branch, from } = path.place;
        if (branch === undefined) return <View key="next">{nextOf(path)}</View>;
        const name = nameOf(from);
        return (
          <View key={branch} style={{ paddingTop: 8 }}>
            <NdText
              size="secondary"
              weight="semibold"
              accessibilityRole="header"
              style={{ paddingHorizontal: ND.gutter }}
            >
              {branch === "yes"
                ? gt`After a “Yes” to “${{ name }}”`
                : gt`After a “No” to “${{ name }}”`}
            </NdText>
            {nextOf(path)}
          </View>
        );
      })}
    </>
  );
}

/** A new automation told whole: every step on every path, with every setting. */
export function WholeAutomation(
  props: Omit<TellProps, "before" | "after" | "isWhole"> & {
    readonly graph: AutomationGraph;
    readonly ownRights: OwnRights;
  },
) {
  const gt = useGT();
  const { bots, graph, services } = props;
  const nameOf = useNameOf(graph, services, bots);
  const { chain, loose, whole } = wholeAutomation(graph, props.ownRights);
  const shown = { after: graph, services, bots };
  return (
    <>
      <Chain {...shown} nameOf={nameOf} chain={chain} />
      {loose.length === 0 ? null : (
        <NdText
          size="secondary"
          className="text-nd-attention"
          style={{ paddingHorizontal: ND.gutter, paddingTop: 12 }}
        >
          {gt`Nothing leads to these steps yet`}
        </NdText>
      )}
      {loose.map((each) => (
        <Chain key={`loose:${loose.indexOf(each)}`} {...shown} nameOf={nameOf} chain={each} />
      ))}
      <AutomationChanges {...shown} before={EMPTY_AUTOMATION_GRAPH} changes={whole} isWhole />
    </>
  );
}
