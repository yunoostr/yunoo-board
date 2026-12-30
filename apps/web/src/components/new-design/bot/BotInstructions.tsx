import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { botEnvironment } from "~/state/bots";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import ChatMarkdown from "../../ChatMarkdown";
import type { BotSave } from "../../settings/BotFieldError";
import { Textarea } from "../../ui/textarea";
import { PageButton } from "../PageButton";
import { Block, BlockAction, BlockEmpty } from "./Block";
import { useKeptText } from "./useKeptText";

export const botInstructionsKey = (environmentId: EnvironmentId, bot: Pick<Bot, "id">) =>
  `bot-instructions:${environmentId}:${bot.id}`;

/** Past this, the settings under them would be out of sight. */
const isLong = (text: string) => text.length > 700 || text.split("\n").length > 14;

/** Who a bot is and how it works. They save as they are typed, and none of it is ever lost. */
export function BotInstructions(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  /** What the server has. */
  readonly instructions: string;
  readonly canEdit: boolean;
  readonly save: BotSave;
}) {
  const gt = useGT();
  const m = useMessages();
  const { bot, canEdit, environmentId, save } = props;
  const readDetails = useAtomQueryRunner(botEnvironment.details, {
    refresh: true,
    reportFailure: false,
  });
  const text = useKeptText(
    botInstructionsKey(environmentId, bot),
    props.instructions,
    (instructions) => save({ instructions }),
    async () => {
      const result = await readDetails({ environmentId, input: { id: bot.id } });
      return result._tag === "Success"
        ? { text: result.value.instructions }
        : {
            error: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not save.`,
          };
    },
  );
  // The choice between the two texts comes first: trying again would not settle it.
  const error = text.conflict === null ? text.error : null;
  const title = gt({ context: "what a bot is told about its work, on its page" })`Instructions`;
  const [isOpen, setOpen] = useState(false);
  const [isWhole, setWhole] = useState(false);
  // What could not be saved is never out of sight.
  const isEditing = canEdit && (isOpen || error !== null || text.conflict !== null);
  const long = isLong(text.value);

  if (!isEditing) {
    return (
      <Block
        title={title}
        action={
          canEdit ? <BlockAction onClick={() => setOpen(true)}>{gt`Edit`}</BlockAction> : undefined
        }
      >
        {text.value.trim() === "" ? (
          <BlockEmpty>{gt({
            context: "what a bot is told about its work, on its page",
          })`No instructions yet`}</BlockEmpty>
        ) : (
          <>
            <div
              className={cn(
                "text-nd-body text-nd-text-muted [&_.chat-markdown]:text-nd-body [&_.chat-markdown]:text-nd-text-muted",
                long &&
                  !isWhole &&
                  "max-h-60 overflow-hidden [mask-image:linear-gradient(to_bottom,black_75%,transparent)]",
              )}
            >
              <ChatMarkdown text={text.value} cwd={undefined} parseRawHtml={false} />
            </div>
            {long ? (
              <BlockAction className="mt-2" onClick={() => setWhole(!isWhole)}>
                {isWhole ? gt`Show less` : gt`Show more`}
              </BlockAction>
            ) : null}
          </>
        )}
      </Block>
    );
  }
  return (
    <Block title={title}>
      {text.conflict === null ? null : (
        <div role="alert" className="mb-2.5 flex flex-col gap-2.5 text-nd-control text-nd-text">
          <p>
            {gt`${{ name: bot.name }}'s instructions changed since you wrote these, which were not saved yet.`}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <PageButton onClick={text.keepMine}>{gt`Save mine`}</PageButton>
            <PageButton onClick={text.takeTheirs}>{gt`Drop mine`}</PageButton>
          </div>
        </div>
      )}
      <Textarea
        autoFocus={isOpen}
        aria-label={title}
        aria-invalid={error !== null}
        className="max-h-[60vh] min-h-50"
        rows={10}
        value={text.value}
        readOnly={text.conflict !== null}
        onChange={(event) => text.onChange(event.target.value)}
        onBlur={text.flush}
      />
      {error === null ? null : (
        <p role="alert" className="mt-2 text-xs text-destructive-foreground">
          {error} {gt`Your text is kept on this device.`}
        </p>
      )}
      <div className="mt-2 flex min-h-6.5 items-center gap-2">
        <span role="status" className="min-w-0 flex-1 text-xs text-nd-text-faint">
          {error !== null || text.conflict !== null
            ? null
            : text.isPending
              ? gt`Saving…`
              : gt`Saved as you type`}
        </span>
        {error !== null ? (
          <PageButton onClick={text.flush}>{gt`Try again`}</PageButton>
        ) : text.conflict === null ? (
          <PageButton
            onClick={() => {
              text.flush();
              setOpen(false);
            }}
          >
            {gt({ context: "button that closes an editor" })`Done`}
          </PageButton>
        ) : null}
      </div>
    </Block>
  );
}
