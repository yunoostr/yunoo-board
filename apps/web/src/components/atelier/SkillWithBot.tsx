import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type { Bot, BotId, BotSkillName, EnvironmentId, SkillDraft } from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useId, useRef, useState } from "react";

import { botEnvironment } from "~/state/bots";
import { useAtomCommand } from "~/state/use-atom-command";
import { StillBotAvatar } from "../bots/BotAvatar";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { InputGroup } from "../ui/input-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";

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
  const id = useId();
  const start = useAtomCommand(botEnvironment.startSkillDraft, { reportFailure: false });
  const mergeSkill = useAtomCommand(botEnvironment.mergeSkill, { reportFailure: false });
  const { merge } = props;
  const [botId, setBotId] = useState<BotId | null>(props.botId ?? props.bots[0]?.id ?? null);
  const [request, setRequest] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const bot = props.bots.find((candidate) => candidate.id === botId);
  // Two quick clicks start one draft.
  const starting = useRef(false);
  const begin = async () => {
    if (botId === null || (merge === undefined && request.trim() === "") || starting.current) {
      return;
    }
    starting.current = true;
    setPending(true);
    const result =
      merge === undefined
        ? await start({
            environmentId: props.environmentId,
            input: { botId, request: request.trim() },
          })
        : await mergeSkill({
            environmentId: props.environmentId,
            input: { botId, name: merge.name, request: request.trim() },
          });
    setPending(false);
    starting.current = false;
    if (result._tag === "Success") props.onStarted(result.value);
    else {
      setProblem(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Something went wrong.`,
      );
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>
            {merge === undefined ? (
              <T>Create a skill with a bot</T>
            ) : (
              <T>Ask a bot to bring them together</T>
            )}
          </DialogTitle>
          <DialogDescription>
            {merge === undefined
              ? gt`It asks its questions, writes it as you watch, then you try it.`
              : gt`It reads the ${{ count: merge.count }} versions and proposes one. Nothing changes before you approve.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <label htmlFor={`${id}-bot`} className="text-sm font-medium">
                <T>Which bot?</T>
              </label>
              <Select
                value={botId}
                items={Object.fromEntries(
                  props.bots.map((candidate) => [candidate.id, candidate.name]),
                )}
                onValueChange={(value) => {
                  const picked = props.bots.find((candidate) => candidate.id === value);
                  if (picked !== undefined) setBotId(picked.id);
                }}
              >
                <SelectTrigger id={`${id}-bot`}>
                  {bot === undefined ? null : (
                    <StillBotAvatar environmentId={props.environmentId} bot={bot} size={22} />
                  )}
                  <SelectValue />
                  {bot === undefined ? null : (
                    <span className="ms-auto truncate text-muted-foreground">{bot.role}</span>
                  )}
                </SelectTrigger>
                <SelectPopup>
                  {props.bots.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor={`${id}-request`} className="text-sm font-medium">
                {merge === undefined ? (
                  <T>What you want, in one sentence</T>
                ) : (
                  <T>What you expect</T>
                )}
              </label>
              <InputGroup variant="filled">
                <Textarea
                  id={`${id}-request`}
                  unstyled
                  rows={3}
                  value={request}
                  placeholder={
                    merge === undefined
                      ? gt`A skill that writes Friday's changelog from the merged pull requests.`
                      : gt`One review that works on Claude and on Codex, with the points of each project.`
                  }
                  onChange={(event) => setRequest(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void begin();
                  }}
                />
              </InputGroup>
            </div>
            {problem === null ? null : (
              <p role="alert" className="text-sm text-destructive-foreground">
                {problem}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="ghost" onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={pending || botId === null || (merge === undefined && request.trim() === "")}
            onClick={() => void begin()}
          >
            {merge === undefined ? <T>Start</T> : gt`Ask ${{ name: bot?.name ?? "" }}`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
