import type { Bot, EnvironmentId, ScopedThreadRef, ServerProviderSkill } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { BotIcon, ChevronDownIcon } from "lucide-react";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { usePrimaryBots, usePrimaryBotSkills } from "~/state/bots";
import { useThreadShell } from "~/state/entities";
import { BotAvatar } from "../bots/BotAvatar";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";
import { useComposerMenuState } from "./useComposerMenuState";

const NO_BOT = "";

/**
 * The bot a composer sends to. A new thread picks one; a bot's thread keeps its own. Bots live on
 * this computer's server, so other environments have none.
 */
/** The bot a new thread's draft goes to; null once that bot is deleted. */
export function useDraftBot(environmentId: EnvironmentId, draftId: DraftId | null): Bot | null {
  const primary = usePrimaryBots();
  const botId = useComposerDraftStore((store) =>
    draftId === null ? undefined : store.getDraftThread(draftId)?.botId,
  );
  if (botId === undefined || primary.environmentId !== environmentId) return null;
  return primary.bots.find((bot) => bot.id === botId) ?? null;
}

/** The skills `/` offers in a bot's thread: its own folder plus those enabled in `bot.json`. Null without a bot. */
export function useComposerBotSkills(bot: Bot | null): {
  skills: ReadonlyArray<ServerProviderSkill> | null;
  loaded: boolean;
} {
  const loadedSkills = usePrimaryBotSkills(bot?.id ?? null).data;
  if (bot === null) return { skills: null, loaded: true };
  const skills = (loadedSkills ?? [])
    .filter((skill) => skill.source === "bot" || bot.skills.includes(skill.name))
    .map((skill) => ({
      name: skill.name,
      description: skill.description === "" ? undefined : skill.description,
      path: skill.path,
      enabled: true,
    }));
  return { skills, loaded: loadedSkills !== null };
}

export function useComposerBot(input: {
  environmentId: EnvironmentId;
  routeKind: "server" | "draft";
  routeThreadRef: ScopedThreadRef;
  draftId: DraftId | null;
}) {
  const primary = usePrimaryBots();
  const bots = primary.environmentId === input.environmentId ? primary.bots : [];
  const draftBot = useDraftBot(input.environmentId, input.draftId);
  const shell = useThreadShell(input.routeKind === "server" ? input.routeThreadRef : null);
  const shellBotId = shell?.source.botId;
  // A deleted bot leaves its threads as plain ones.
  const bot =
    input.routeKind === "draft"
      ? draftBot
      : (bots.find((candidate) => candidate.id === shellBotId) ?? null);
  const editable = input.routeKind === "draft" && input.draftId !== null && bots.length > 0;
  const select = (next: Bot | null) => {
    if (input.draftId === null) return;
    useComposerDraftStore
      .getState()
      .setDraftThreadContext(input.draftId, { botId: next === null ? null : next.id });
  };
  return { environmentId: primary.environmentId, bots, bot, editable, select };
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
  const { bot, bots, editable, environmentId } = props.state;
  const label = (
    <>
      {bot === null ? (
        <BotIcon aria-hidden />
      ) : (
        <BotAvatar environmentId={environmentId} bot={bot} className="size-5 bg-muted" />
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
        <MenuRadioGroup
          value={bot?.id ?? NO_BOT}
          onValueChange={(value) => {
            props.state.select(bots.find((candidate) => candidate.id === value) ?? null);
            props.onSelect?.();
            setOpen(false);
          }}
        >
          <MenuRadioItem value={NO_BOT}>
            <span className="flex items-center gap-2">
              <BotIcon aria-hidden className="size-4 text-muted-foreground" />
              {gt`No bot`}
            </span>
          </MenuRadioItem>
          {bots.map((candidate) => (
            <MenuRadioItem key={candidate.id} value={candidate.id}>
              <span className="flex min-w-0 items-center gap-2">
                <BotAvatar
                  environmentId={environmentId}
                  bot={candidate}
                  className="size-5 bg-muted"
                />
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
