import type { Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { type ReactNode, useId, useRef, useState } from "react";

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
import { StillBotAvatar } from "./BotAvatar";

/** Which bot, and what is wanted of it in the user's words. */
export function AskBotDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<Bot>;
  readonly botId: BotId | null;
  readonly title: ReactNode;
  readonly description: ReactNode;
  /** The question over the request. */
  readonly label: ReactNode;
  readonly placeholder: string;
  /** The most characters a request holds; no limit is said without it. */
  readonly maxLength?: number;
  readonly mayBeEmpty?: boolean;
  /** What the button says; "Start" by default. */
  readonly submitLabel?: (bot: Bot | undefined) => string;
  readonly onClose: () => void;
  /** Resolves to what went wrong, said in the window; null once started. */
  readonly onStart: (botId: BotId, request: string) => Promise<string | null>;
}) {
  const gt = useGT();
  const id = useId();
  const [botId, setBotId] = useState<BotId | null>(props.botId ?? props.bots[0]?.id ?? null);
  const [request, setRequest] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const bot = props.bots.find((candidate) => candidate.id === botId);
  const { maxLength } = props;
  const isTooLong = maxLength !== undefined && request.trim().length > maxLength;
  const isReady =
    botId !== null && !isTooLong && (props.mayBeEmpty === true || request.trim() !== "");
  // Two quick clicks start once.
  const starting = useRef(false);
  const begin = async () => {
    if (botId === null || !isReady || starting.current) return;
    starting.current = true;
    setPending(true);
    const failure = await props.onStart(botId, request.trim());
    setPending(false);
    starting.current = false;
    setProblem(failure);
  };
  const said = isTooLong
    ? gt`It is too long: ${{ count: maxLength }} characters at most.`
    : problem;
  return (
    <Dialog
      open
      // A click beside the window does not lose what was typed.
      disablePointerDismissal={request.trim() !== ""}
      onOpenChange={(open) => !open && props.onClose()}
    >
      <DialogPopup className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.description}</DialogDescription>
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
                {props.label}
              </label>
              <InputGroup variant="filled">
                <Textarea
                  id={`${id}-request`}
                  unstyled
                  rows={3}
                  value={request}
                  placeholder={props.placeholder}
                  onChange={(event) => setRequest(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void begin();
                  }}
                />
              </InputGroup>
            </div>
            {said === null ? null : (
              <p role="alert" className="text-sm text-destructive-foreground">
                {said}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="ghost" onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
          <Button disabled={pending || !isReady} onClick={() => void begin()}>
            {props.submitLabel === undefined ? <T>Start</T> : props.submitLabel(bot)}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
