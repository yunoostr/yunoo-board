import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotId,
  type EnvironmentId,
  type ScopedThreadRef,
  type ServerProviderSkill,
} from "@yunoo/contracts";
import { useGT } from "gt-react";
import { BotIcon, ChevronDownIcon } from "lucide-react";

import { botTabsOf, type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useNewDesign } from "~/hooks/useNewDesign";
import { useSetThreadBot } from "~/hooks/useSetThreadBot";
import { useBotsOf, useBotSkills } from "~/state/bots";
import { useThreadShell } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadDetails } from "~/state/threads";
import { BotFace } from "../bots/BotFace";
import { threadBotMenu } from "../threadActionMenu.logic";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { botComposerSkills } from "./composerBotItems";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";
import { useComposerMenuState } from "./useComposerMenuState";

const NO_BOT = "";

/** The id of the bot a draft goes to, as the draft keeps it: known before the bot list arrives. */
export function useDraftBotId(draftId: DraftId | null): BotId | null {
  return useComposerDraftStore((store) =>
    draftId === null ? null : (store.getDraftThread(draftId)?.botId ?? null),
  );
}

/** The bot a new thread's draft goes to; null once that bot is deleted. */
export function useDraftBot(environmentId: EnvironmentId, draftId: DraftId | null): Bot | null {
  const { bots } = useBotsOf(environmentId);
  const botId = useDraftBotId(draftId);
  if (botId === null) return null;
  return bots.find((bot) => bot.id === botId) ?? null;
}

/**
 * Whether this unsent chat shows as one of its bot's, among that bot's tabs: a conversation with it,
 * with no page of its own to choose a bot. Once the bot is deleted, it is an ordinary new thread.
 */
export function useIsBotTabDraft(environmentId: EnvironmentId, draftId: DraftId | null): boolean {
  const newDesign = useNewDesign();
  const { bots, loaded } = useBotsOf(environmentId);
  const botId = useComposerDraftStore((store) =>
    draftId === null ? undefined : botTabsOf(store.getDraftThread(draftId)),
  );
  return newDesign && botId !== undefined && (!loaded || bots.some((bot) => bot.id === botId));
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
  // As in the thread's menu: a connection that can't operate the thread can't switch its bot.
  const canOperate = useEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope);
  // A queued message also blocks a switch: the server refuses one until the queue is empty.
  const queued = useAtomValue(environmentThreadDetails.queuedCountAtom(input.routeThreadRef));
  const shellBotId = shell?.source.botId;
  // A deleted bot leaves its threads as plain ones.
  const bot =
    input.routeKind === "draft"
      ? draftBot
      : (bots.find((candidate) => candidate.id === shellBotId) ?? null);
  const menu =
    input.routeKind === "server" && shell !== null && canOperate
      ? threadBotMenu(shell, bots)
      : undefined;
  const editable =
    input.routeKind === "draft" ? input.draftId !== null && bots.length > 0 : menu !== undefined;
  const busy = menu?.busy === true || (input.routeKind === "server" && queued > 0);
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
