import {
  AuthOrchestrationOperateScope,
  type Bot,
  type EnvironmentId,
  type YunooIssue,
  type YunooIssueActor,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { UserIcon } from "lucide-react";

import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { yunooIssueEnvironment } from "~/state/yunooIssues";
import { BotAvatar } from "../bots/BotAvatar";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { assigneeBots } from "./yunooIssues.logic";

/** The assignee's avatar, or a dashed circle when nobody is assigned. */
export function Assignee(props: {
  readonly environmentId: EnvironmentId | null;
  readonly assignee: YunooIssue["assignee"];
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const { assignee } = props;
  if (assignee === null) {
    return (
      <span
        role="img"
        aria-label={gt`Unassigned`}
        className="flex size-5 items-center justify-center rounded-full border border-dashed text-muted-foreground"
      >
        <UserIcon aria-hidden className="size-3" />
      </span>
    );
  }
  if (assignee.type === "owner") {
    return (
      <span
        role="img"
        aria-label={gt`Assigned to me`}
        className="flex size-5 items-center justify-center rounded-full bg-primary text-3xs font-semibold text-primary-foreground"
      >
        {gt`Me`.slice(0, 2)}
      </span>
    );
  }
  const bot = props.bots.find((candidate) => candidate.id === assignee.botId);
  return bot === undefined ? (
    <span role="img" aria-label={assignee.botId} className="size-5 rounded-full bg-muted" />
  ) : (
    <span role="img" aria-label={bot.name} className="flex">
      <BotAvatar environmentId={props.environmentId} bot={bot} className="size-5 bg-muted" />
    </span>
  );
}

/** The issue's assignee; picking a bot starts its task on the issue, and unassigning stops it. */
export function YunooIssueAssigneeMenu(props: {
  readonly issue: YunooIssue;
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<Bot>;
  /** Shows the assignee's name next to the avatar, as in the issue's properties. */
  readonly withName?: boolean;
}) {
  const gt = useGT();
  const { issue, environmentId } = props;
  const canAssign = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const update = useAtomCommand(yunooIssueEnvironment.update);
  const assigned = issue.assignee;
  const bot =
    assigned?.type === "bot" ? props.bots.find((entry) => entry.id === assigned.botId) : undefined;
  const name =
    assigned === null
      ? gt`Unassigned`
      : assigned.type === "owner"
        ? gt`Me`
        : (bot?.name ?? assigned.botId);
  const { inProject, others } = assigneeBots(props.bots, issue.projectId);

  const assign = (assignee: YunooIssueActor | null) => {
    if (environmentId === null) return;
    void update({ environmentId, input: { id: issue.id, assignee } });
  };
  const botItem = (entry: Bot) => (
    <MenuItem key={entry.id} onClick={() => assign({ type: "bot", botId: entry.id })}>
      <BotAvatar environmentId={environmentId} bot={entry} className="size-4 bg-muted" />
      <MenuItemLabel>{entry.name}</MenuItemLabel>
    </MenuItem>
  );

  return (
    <Menu>
      <MenuTrigger
        disabled={environmentId === null || !canAssign}
        aria-label={gt`Assignee: ${{ name }}`}
        render={
          props.withName === true ? (
            <Button variant="ghost" size="sm" />
          ) : (
            <Button variant="ghost" size="icon-xs-pill" />
          )
        }
      >
        <Assignee environmentId={environmentId} assignee={assigned} bots={props.bots} />
        {props.withName === true ? <span className="truncate">{name}</span> : null}
      </MenuTrigger>
      <MenuPopup align="end">
        {inProject.length === 0 ? null : (
          <MenuGroup>
            <MenuGroupLabel>
              <T>Bots on this project</T>
            </MenuGroupLabel>
            {inProject.map(botItem)}
          </MenuGroup>
        )}
        {others.length === 0 ? null : (
          <MenuGroup>
            <MenuGroupLabel>
              <T>Other bots, added to the project</T>
            </MenuGroupLabel>
            {others.map(botItem)}
          </MenuGroup>
        )}
        {props.bots.length === 0 ? null : <MenuSeparator />}
        <MenuItem onClick={() => assign({ type: "owner" })}>
          <MenuItemLabel>
            <T>Me</T>
          </MenuItemLabel>
        </MenuItem>
        <MenuItem disabled={assigned === null} onClick={() => assign(null)}>
          <MenuItemLabel>
            <T>Unassign</T>
          </MenuItemLabel>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
