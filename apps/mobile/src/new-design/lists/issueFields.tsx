import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { STANDALONE_TRACKER_NAMES } from "@yunoo/client-runtime/workflows";
import { assigneeBots, YUNOO_ISSUE_PRIORITY_ORDER } from "@yunoo/client-runtime/yunoo-issues";
import type {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  YunooIssueActor,
  YunooIssuePriority,
} from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import type { Ref } from "react";
import { View, type TextInputInstance } from "react-native";

import { BotFace } from "../../components/BotFace";
import { AppTextInput } from "../../components/ui/AppText";
import { useEnvironmentBots } from "../../state/bot-directory";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRowIcon } from "../NdRow";
import { useNewDesignTextStyle } from "../NdText";
import { ChoiceRow, type Choice, type ChoiceGroup } from "./ChoiceRow";

export const issueTrackerName = (tracker: IssueTrackerKind) =>
  sourceControlClients.find(tracker)?.label ?? STANDALONE_TRACKER_NAMES[tracker] ?? tracker;

/** The title and the text of an issue, written where they are read. */
export function IssueTextFields(props: {
  readonly titleRef?: Ref<TextInputInstance>;
  readonly title: string;
  readonly onTitleChange: (title: string) => void;
  /** How long a title the place it goes to takes. */
  readonly titleMaxLength: number;
  readonly description: string;
  readonly onDescriptionChange: (description: string) => void;
  readonly disabled?: boolean;
  readonly autoFocus?: boolean;
}) {
  // Taken out of the props: the compiler gives up on an object that is read next to its ref.
  const { titleRef, ...fields } = props;
  const gt = useGT();
  const titleStyle = useNewDesignTextStyle("title");
  const bodyStyle = useNewDesignTextStyle("body");
  const field = "min-h-0 rounded-none border-0 bg-transparent px-0 py-0 text-nd-text";
  return (
    <View style={{ gap: 10, paddingHorizontal: ND.gutter, paddingTop: 6, paddingBottom: 10 }}>
      <AppTextInput
        ref={titleRef}
        className={`${field} font-yunoo-bold`}
        style={titleStyle}
        value={fields.title}
        // A title is one line: Return in it would only add a break the list cannot show.
        onChangeText={(text) => fields.onTitleChange(text.replaceAll("\n", " "))}
        placeholder={gt({ context: "of an issue" })`Title`}
        accessibilityLabel={gt({ context: "of an issue" })`Title`}
        maxLength={fields.titleMaxLength}
        editable={fields.disabled !== true}
        autoFocus={fields.autoFocus}
        multiline
        scrollEnabled={false}
        submitBehavior="blurAndSubmit"
        returnKeyType="done"
      />
      <AppTextInput
        className={field}
        style={[
          bodyStyle,
          { minHeight: (bodyStyle.lineHeight ?? 0) * 3, textAlignVertical: "top" },
        ]}
        value={fields.description}
        onChangeText={fields.onDescriptionChange}
        placeholder={gt`What is wrong, or what is needed`}
        accessibilityLabel={gt`Description`}
        editable={fields.disabled !== true}
        multiline
        scrollEnabled={false}
      />
    </View>
  );
}

const BARS: Record<YunooIssuePriority, number> = { urgent: 3, high: 3, medium: 2, low: 1, none: 0 };

/** Three bars, filled up to the priority. Its row says the name. */
function PriorityIcon(props: { readonly priority: YunooIssuePriority }) {
  const color = props.priority === "urgent" ? "bg-nd-negative" : "bg-nd-muted";
  return (
    <NdRowIcon>
      <View className="flex-row items-end" style={{ gap: 3, height: 16 }}>
        {[7, 11, 15].map((height, index) => (
          <View
            key={height}
            className={color}
            style={{
              width: 3,
              height,
              borderRadius: 1.5,
              opacity: index < BARS[props.priority] ? 1 : 0.3,
            }}
          />
        ))}
      </View>
    </NdRowIcon>
  );
}

export function usePriorityLabels(): Record<YunooIssuePriority, string> {
  const gt = useGT();
  return {
    none: gt({ context: "issue priority" })`None`,
    urgent: gt({ context: "issue priority" })`Urgent`,
    high: gt({ context: "issue priority" })`High`,
    medium: gt({ context: "issue priority" })`Medium`,
    low: gt({ context: "issue priority" })`Low`,
  };
}

export function PriorityRow(props: {
  readonly priority: YunooIssuePriority;
  readonly disabled?: boolean;
  readonly onPick?: (priority: YunooIssuePriority) => void;
}) {
  const gt = useGT();
  const labels = usePriorityLabels();
  const { onPick } = props;
  return (
    <ChoiceRow
      title={gt`Priority`}
      value={labels[props.priority]}
      leading={<PriorityIcon priority={props.priority} />}
      disabled={props.disabled}
      groups={
        onPick
          ? [
              {
                choices: YUNOO_ISSUE_PRIORITY_ORDER.map((priority) => ({
                  key: priority,
                  label: labels[priority],
                  leading: <PriorityIcon priority={priority} />,
                  selected: priority === props.priority,
                  onPick: () => onPick(priority),
                })),
              },
            ]
          : []
      }
    />
  );
}

/** Who works on an issue Yunoo keeps: the owner, nobody, or a bot, which starts on it at once. */
export function ActorRow(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly assignee: YunooIssueActor | null;
  readonly disabled?: boolean;
  readonly onPick?: (assignee: YunooIssueActor | null) => void;
}) {
  const gt = useGT();
  const { environmentId, assignee, onPick } = props;
  const bots = useEnvironmentBots(environmentId);
  const { inProject, others } = assigneeBots(bots, props.projectId);
  const assigned =
    assignee?.type === "bot" ? bots.find((bot) => bot.id === assignee.botId) : undefined;
  const me = gt({ context: "the person using the app, as the one who works on an issue" })`Me`;
  const nobody = gt({ context: "no assignees" })`Nobody`;
  const face = (bot: (typeof bots)[number], size: number) => (
    <BotFace environmentId={environmentId} bot={bot} mood="idle" size={size} smallBadge />
  );
  const pick = (next: YunooIssueActor | null) => () => onPick?.(next);
  const botChoice = (bot: (typeof bots)[number]): Choice => ({
    key: bot.id,
    label: bot.name,
    leading: face(bot, ND.smallFace),
    selected: bot === assigned,
    onPick: pick({ type: "bot", botId: bot.id }),
  });
  const groups: ReadonlyArray<ChoiceGroup> = onPick
    ? [
        {
          choices: [
            {
              key: "me",
              label: me,
              icon: "person.crop.circle",
              selected: assignee?.type === "owner",
              onPick: pick({ type: "owner" }),
            },
            {
              key: "nobody",
              label: nobody,
              icon: "xmark",
              selected: assignee === null,
              onPick: pick(null),
            },
          ],
        },
        { title: gt`Bots of the project`, choices: inProject.map(botChoice) },
        { title: gt`Added to the project if you pick them`, choices: others.map(botChoice) },
      ]
    : [];
  return (
    <ChoiceRow
      title={gt({ context: "who works on an issue" })`Assigned to`}
      value={
        assignee === null
          ? nobody
          : assignee.type === "owner"
            ? me
            : (assigned?.name ?? gt`A deleted bot`)
      }
      leading={
        <NdRowIcon>
          {assigned ? (
            face(assigned, 28)
          ) : (
            <NdIcon name="person.crop.circle" tintColorClassName="accent-nd-muted" />
          )}
        </NdRowIcon>
      }
      disabled={props.disabled}
      groups={groups}
    />
  );
}
