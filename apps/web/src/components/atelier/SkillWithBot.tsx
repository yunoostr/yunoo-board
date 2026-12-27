import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type { Bot, BotId, BotSkillName, EnvironmentId, SkillDraft } from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";

import { botEnvironment } from "~/state/bots";
import { useAtomCommand } from "~/state/use-atom-command";
import { AskBotDialog } from "../bots/AskBotDialog";

/**
 * "Create with a bot": which bot, and what the skill is for in one sentence. Starting opens the
 * bot's thread in a draft; nothing is written in a skills folder before it is saved.
 */
export function SkillWithBot(props: {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<Bot>;
  readonly botId: BotId | null;
  readonly onClose: () => void;
  readonly onStarted: (draft: SkillDraft) => void;
  /** Brings a skill's versions together instead of writing a new one; the request may be empty. */
  readonly merge?: { readonly name: BotSkillName; readonly count: number };
}) {
  const gt = useGT();
  const m = useMessages();
  const start = useAtomCommand(botEnvironment.startSkillDraft, { reportFailure: false });
  const mergeSkill = useAtomCommand(botEnvironment.mergeSkill, { reportFailure: false });
  const { environmentId, merge } = props;
  return (
    <AskBotDialog
      environmentId={environmentId}
      bots={props.bots}
      botId={props.botId}
      title={
        merge === undefined ? (
          <T>Create a skill with a bot</T>
        ) : (
          <T>Ask a bot to bring them together</T>
        )
      }
      description={
        merge === undefined
          ? gt`It asks its questions, writes it as you watch, then you try it.`
          : gt`It reads the ${{ count: merge.count }} versions and proposes one. Nothing changes before you approve.`
      }
      label={merge === undefined ? <T>What you want, in one sentence</T> : <T>What you expect</T>}
      placeholder={
        merge === undefined
          ? gt`A skill that writes Friday's changelog from the merged pull requests.`
          : gt`One review that works on Claude and on Codex, with the points of each project.`
      }
      mayBeEmpty={merge !== undefined}
      {...(merge === undefined
        ? {}
        : { submitLabel: (bot: Bot | undefined) => gt`Ask ${{ name: bot?.name ?? "" }}` })}
      onClose={props.onClose}
      onStart={async (botId, request) => {
        const result =
          merge === undefined
            ? await start({ environmentId, input: { botId, request } })
            : await mergeSkill({ environmentId, input: { botId, name: merge.name, request } });
        if (result._tag !== "Success") {
          return (
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Something went wrong.`
          );
        }
        props.onStarted(result.value);
        return null;
      }}
    />
  );
}
