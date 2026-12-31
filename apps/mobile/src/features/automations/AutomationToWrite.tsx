import type { AutomationProjectServices } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useResolveClassNames } from "uniwind";

import { BotFace } from "../../components/BotFace";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { CircleDotIcon, GitPullRequestArrowIcon, InboxIcon, MessageSquareIcon } from "../../icons";
import { AutomationIcon } from "./AutomationIcon";
import { botOf, type StepBots, useProjectAt } from "./automationStepText";
import { useWithheldText } from "./automationText";
import type { ToWriteLine } from "./useForReal";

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
      const named = botOf(props.bots, step);
      return named === undefined ? null : (
        <BotFace environmentId={named.environmentId} bot={named.bot} mood="idle" size={24} />
      );
    }
    case "notify":
    case "approval":
      return <InboxIcon size={22} color={color} />;
    case "prompt":
      return <MessageSquareIcon size={22} color={color} />;
    case "issue":
    case "pullRequest": {
      const known = props.services[project?.id ?? step.project ?? ""];
      const service = (step.type === "issue" ? known?.issues : known?.pullRequests) ?? undefined;
      return service !== undefined ? (
        <AutomationIcon trigger={null} service={service} />
      ) : step.type === "issue" ? (
        <CircleDotIcon size={22} color={color} />
      ) : (
        <GitPullRequestArrowIcon size={22} color={color} />
      );
    }
    default:
      return <AutomationIcon trigger={null} />;
  }
}

/** What a step writes: its action, on what, then its exact text, whole. */
export function AutomationToWrite(props: {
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
