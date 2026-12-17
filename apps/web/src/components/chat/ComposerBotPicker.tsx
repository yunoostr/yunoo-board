import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { resolveConnectionVersionGap } from "@yunoo/client-runtime/connection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import type {
  Bot,
  BotId,
  EnvironmentId,
  ScopedThreadRef,
  ServerProviderSkill,
} from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";
import { BotIcon, ChevronDownIcon } from "lucide-react";

import { APP_VERSION } from "~/branding";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useBotsOf, useBotSkills } from "~/state/bots";
import { useServerConfigs, useThreadShell } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { BotFace } from "../bots/BotFace";
import { threadBotMenu } from "../threadActionMenu.logic";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { botComposerSkills } from "./composerBotItems";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";
import { useComposerMenuState } from "./useComposerMenuState";

const NO_BOT = "";

/** The bot a new thread's draft goes to; null once that bot is deleted. */
export function useDraftBot(environmentId: EnvironmentId, draftId: DraftId | null): Bot | null {
  const { bots } = useBotsOf(environmentId);
  const botId = useComposerDraftStore((store) =>
    draftId === null ? undefined : store.getDraftThread(draftId)?.botId,
  );
  if (botId === undefined) return null;
  return bots.find((bot) => bot.id === botId) ?? null;
}

/** The skills `/` offers in a bot's thread: its own folder plus those enabled in `bot.json`. Null without a bot. */
export function useComposerBotSkills(
  environmentId: EnvironmentId,
  bot: Bot | null,
): {
  skills: ReadonlyArray<ServerProviderSkill> | null;
  loaded: boolean;
} {
  const loadedSkills = useBotSkills(environmentId, bot?.id ?? null).data;
  if (bot === null) return { skills: null, loaded: true };
  return { skills: botComposerSkills(loadedSkills ?? [], bot), loaded: loadedSkills !== null };
}

/**
 * Gives a thread to another bot, or to none. A server older than this app may not know how,
 * so the failure then asks to update it.
 */
export function useSetThreadBot() {
  const gt = useGT();
  const m = useMessages();
  const serverConfigs = useServerConfigs();
  const setBot = useOrchestrationCommand(threadEnvironment.setBot, { reportFailure: false });
  return async (threadRef: ScopedThreadRef, botId: BotId | null) => {
    const result = await setBot({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, botId },
    });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const gap = resolveConnectionVersionGap({
      serverVersion: serverConfigs.get(threadRef.environmentId)?.environment.serverVersion,
      appVersion: APP_VERSION,
      serverUpdateRequired: false,
    });
    toastManager.add({
      type: "error",
      title: gt`Could not switch bots`,
      description:
        gap?.side === "server"
          ? gt`This environment runs Yunoo ${{ serverVersion: gap.serverVersion }}. Update it to ${{ appVersion: gap.appVersion }} to switch a thread's bot.`
          : (thrownErrorMessage(squashAtomCommandFailure(result), m) ??
            gt`Check the connection and try again.`),
    });
  };
}

export function useComposerBot(input: {
  environmentId: EnvironmentId;
  routeKind: "server" | "draft";
  routeThreadRef: ScopedThreadRef;
  draftId: DraftId | null;
}) {
  const { bots } = useBotsOf(input.environmentId);
  const draftBot = useDraftBot(input.environmentId, input.draftId);
  const shell = useThreadShell(input.routeKind === "server" ? input.routeThreadRef : null);
  const setThreadBot = useSetThreadBot();
  const shellBotId = shell?.source.botId;
  // A deleted bot leaves its threads as plain ones.
  const bot =
    input.routeKind === "draft"
      ? draftBot
      : (bots.find((candidate) => candidate.id === shellBotId) ?? null);
  const menu =
    input.routeKind === "server" && shell !== null ? threadBotMenu(shell, bots) : undefined;
  const editable =
    input.routeKind === "draft" ? input.draftId !== null && bots.length > 0 : menu !== undefined;
  const busy = menu?.busy === true;
  const select = (next: Bot | null) => {
    if (input.routeKind === "server") {
      void setThreadBot(input.routeThreadRef, next === null ? null : next.id);
      return;
    }
    if (input.draftId === null) return;
    useComposerDraftStore
      .getState()
      .setDraftThreadContext(input.draftId, { botId: next === null ? null : next.id });
  };
  return { environmentId: input.environmentId, bots, bot, editable, busy, select };
}

export function ComposerBotPicker(props: {
  state: ReturnType<typeof useComposerBot>;
  size: ComposerControlSize;
  disabled?: boolean;
  onSelect?: () => void;
}) {
  const gt = useGT();
  const composerFloatingLayerProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState();
  const { bot, bots, busy, editable, environmentId } = props.state;
  const label = (
    <>
      {bot === null ? (
        <BotIcon aria-hidden />
      ) : (
        <BotFace environmentId={environmentId} bot={bot} size={20} />
      )}
      <span data-composer-control-label className="max-w-32 truncate">
        {bot === null ? gt`No bot` : bot.name}
      </span>
    </>
  );
  if (!editable) {
    return bot === null ? null : (
      <span
        data-testid="composer-bot"
        className="inline-flex h-7 shrink-0 items-center gap-1.5 px-2 text-sm font-medium text-foreground/80"
      >
        {label}
      </span>
    );
  }
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger
        render={
          <ComposerControl
            size={props.size}
            className="shrink-0"
            disabled={props.disabled}
            aria-label={gt`Bot`}
            data-testid="composer-bot-picker"
          />
        }
      >
        {label}
        <ChevronDownIcon aria-hidden data-composer-control-chevron className="size-3 opacity-60" />
      </MenuTrigger>
      <MenuPopup align="start" {...composerFloatingLayerProps}>
        {busy ? (
          <p
            data-testid="composer-bot-picker-busy"
            className="max-w-64 px-2 py-1.5 text-muted-foreground text-xs"
          >
            {bot === null
              ? gt`You can switch bots once the thread's work finishes.`
              : gt`You can switch bots once ${{ name: bot.name }} finishes.`}
          </p>
        ) : null}
        <MenuRadioGroup
          value={bot?.id ?? NO_BOT}
          onValueChange={(value) => {
            props.state.select(bots.find((candidate) => candidate.id === value) ?? null);
            props.onSelect?.();
            setOpen(false);
          }}
        >
          <MenuRadioItem value={NO_BOT} disabled={busy}>
            <span className="flex items-center gap-2">
              <BotIcon aria-hidden className="size-4 text-muted-foreground" />
              {gt`No bot`}
            </span>
          </MenuRadioItem>
          {bots.map((candidate) => (
            <MenuRadioItem key={candidate.id} value={candidate.id} disabled={busy}>
              <span className="flex min-w-0 items-center gap-2">
                <BotFace environmentId={environmentId} bot={candidate} size={20} />
                <span className="truncate">{candidate.name}</span>
                {candidate.role === "" ? null : (
                  <span className="truncate text-muted-foreground">{candidate.role}</span>
                )}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
