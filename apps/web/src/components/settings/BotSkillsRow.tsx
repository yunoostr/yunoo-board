import { useNavigate } from "@tanstack/react-router";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react";
import { ArrowUpRightIcon, LockIcon } from "lucide-react";

import { useSkillLibrary } from "~/state/bots";
import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";

/** The skills a bot has: those written for it, then those it was given. */
export function useBotSkillNames(environmentId: EnvironmentId, bot: Bot) {
  const library = useSkillLibrary(environmentId).data ?? [];
  const own = library
    .filter((skill) => skill.versions.some((version) => version.botId === bot.id))
    .map((skill) => skill.name);
  return { own, given: bot.skills.filter((name) => !own.includes(name)) };
}

/**
 * The bot's skills at a glance, its own with a lock; they are given and taken off in the Atelier,
 * which opens on this bot.
 */
export function BotSkillsRow(props: { environmentId: EnvironmentId; bot: Bot }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { bot } = props;
  const { own, given } = useBotSkillNames(props.environmentId, bot);
  const count = own.length + given.length;
  return (
    <SettingsRow
      title={gt`Skills`}
      description={gt`${plural({ count }, { one: part`${{ count }} on.`, other: part`${{ count }} on.` })} ${{ name: bot.name }} has only these; the others stay in the Atelier.`}
      control={
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void navigate({ to: "/atelier", search: { bot: bot.id, env: props.environmentId } })
          }
        >
          {gt`Choose in the Atelier`}
          <ArrowUpRightIcon />
        </Button>
      }
    >
      {count === 0 ? null : (
        <ul className="my-2 flex flex-wrap gap-1.5">
          {[...own, ...given].map((name) => (
            <li
              key={name}
              className="flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-0.5 text-xs"
            >
              {own.includes(name) ? (
                <LockIcon
                  aria-label={gt`Written for ${{ name: bot.name }}`}
                  className="size-3 text-muted-foreground"
                />
              ) : null}
              {name}
            </li>
          ))}
        </ul>
      )}
    </SettingsRow>
  );
}
