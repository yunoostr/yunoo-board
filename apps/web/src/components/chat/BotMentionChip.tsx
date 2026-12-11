import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { FolderIcon } from "lucide-react";

import { usePrimaryBots } from "~/state/bots";
import { useProjects } from "~/state/entities";
import { BotAvatar } from "../bots/BotAvatar";
import { ContextChipPopover } from "../contextChipParts";

/** The `bot:<id>` or `project:<id>` in a prompt; text again once it is gone or the composer is on another server. */
export function BotMentionChip(props: {
  environmentId: EnvironmentId | null;
  mentionId: string;
  source: string;
}) {
  const gt = useGT();
  const primary = usePrimaryBots();
  const projects = useProjects();
  const { environmentId, bots } = primary;
  if (props.environmentId !== environmentId) return props.source;
  if (props.source.startsWith("project:")) {
    const project = projects.find(
      (candidate) => candidate.environmentId === environmentId && candidate.id === props.mentionId,
    );
    if (!project) return props.source;
    return (
      <ContextChipPopover
        kind="neutral"
        icon={<FolderIcon aria-hidden className="size-[1em]" />}
        label={project.title}
        accessibleLabel={gt`Project ${{ name: project.title }}`}
        copyMarkdown={props.source}
      >
        <div className="space-y-1 p-2 text-sm">
          <p className="font-medium">{project.title}</p>
        </div>
      </ContextChipPopover>
    );
  }
  const bot = bots.find((candidate) => candidate.id === props.mentionId);
  if (!bot) return props.source;
  return (
    <ContextChipPopover
      kind="neutral"
      icon={<BotAvatar environmentId={environmentId} bot={bot} className="size-[1em] bg-muted" />}
      label={bot.name}
      accessibleLabel={gt`Bot ${{ name: bot.name }}`}
      copyMarkdown={props.source}
    >
      <div className="space-y-1 p-2 text-sm">
        <p className="font-medium">{bot.name}</p>
        {bot.role === "" ? null : <p className="text-muted-foreground">{bot.role}</p>}
      </div>
    </ContextChipPopover>
  );
}
