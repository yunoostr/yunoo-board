import { formatProviderSkillDisplayName } from "@yunoo/shared/inlineSkills";
import type { ComposerPathSearchTarget } from "@yunoo/client-runtime/state/threads";
import {
  resolveProviderSkillSourceKind,
  type ProviderSkillSourceKind,
} from "@yunoo/client-runtime/providerSkills";
import { Link } from "@tanstack/react-router";
import {
  type Bot,
  type EnvironmentId,
  type EnvironmentMachineKind,
  type ProjectEntry,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type LinearIssueMatch,
  type PullRequestContextMetadata,
  type ScopedThreadRef,
  type ServerProviderSkill,
  type ServerProviderSlashCommand,
} from "@yunoo/contracts";
import {
  BlocksIcon,
  FolderIcon,
  MessagesSquareIcon,
  PackageIcon,
  SettingsIcon,
  UserRoundIcon,
  type IconComponent,
} from "~/icons";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from "react";

import { type ComposerSlashCommand, type ComposerTriggerKind } from "../../composer-logic";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Command, CommandGroup, CommandGroupLabel, CommandItem, CommandList } from "../ui/command";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { BotFace } from "../bots/BotFace";
import { LinearIcon } from "../Icons";
import { LinearStatusIcon } from "../linearIssues/LinearIssueRow";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ComposerBanner } from "./ComposerBanner";
import { splitBotSlashItems } from "./composerBotItems";
import { resolvePullRequestState } from "../pullRequest/pullRequestPresentation";

export type ComposerCommandItem =
  | {
      id: string;
      type: "bot";
      environmentId: EnvironmentId;
      bot: Bot;
      /** Set on the first bot of a group. */
      heading?: { title: string; note?: string };
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "path";
      path: string;
      pathKind: ProjectEntry["kind"];
      searchTarget: ComposerPathSearchTarget;
      /** Written into the prompt in place of the file link, for a bot thread's project. */
      insert?: string;
      /** Set on the first project of a bot thread's group. */
      heading?: { title: string; note?: string };
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "slash-command";
      command: ComposerSlashCommand;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "provider-slash-command";
      provider: ProviderDriverKind;
      command: ServerProviderSlashCommand;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "skill";
      provider: ProviderDriverKind;
      skill: ServerProviderSkill;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "linear-issue";
      issue: LinearIssueMatch;
      /** Set on the first issue. */
      heading?: { title: string; note?: string };
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "pull-request";
      pullRequest: PullRequestContextMetadata;
      /** Set on the first pull request of a list that can also hold Linear issues. */
      heading?: { title: string; note?: string };
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "thread";
      thread: ScopedThreadRef;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "environment";
      environmentId: EnvironmentId;
      machine: EnvironmentMachineKind;
      label: string;
      description: string;
    }
  | {
      id: string;
      type: "model";
      instanceId: ProviderInstanceId;
      model: string;
      driverKind: ProviderDriverKind;
      providerDisplayName: string;
      acpRegistryAgentId: string | undefined;
      acpRegistryIconUrl: string | undefined;
      label: string;
      description: string;
    };

const HIDDEN_BY_MODAL = '[aria-hidden="true"], [inert]';

function isOwnFocusTarget(list: HTMLElement, listId: string, node: EventTarget | null) {
  return (
    node instanceof Element &&
    (list.contains(node) || node.closest(`[aria-controls="${CSS.escape(listId)}"]`) !== null)
  );
}

export const ComposerCommandMenu = memo(function ComposerCommandMenu(props: {
  listId: string;
  items: ComposerCommandItem[];
  resolvedTheme: "light" | "dark";
  isLoading: boolean;
  triggerKind: ComposerTriggerKind | null;
  emptyStateText?: string;
  /** A line in the place of a group still being read. */
  pendingGroup?: { readonly text: string; readonly isLast: boolean } | null;
  bot?: Bot | null;
  botEnvironmentId?: EnvironmentId | null;
  /** Null while a bot's skills load. */
  botSkillCount?: number | null;
  activeItemId: string | null;
  onHighlightedItemChange: (itemId: string | null) => void;
  onSelect: (item: ComposerCommandItem) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const listRef = useRef<HTMLDivElement>(null);
  const highlightScrollTopRef = useRef<number | null>(null);
  const pointerHighlightedItemIdRef = useRef<string | null>(null);
  const previousActiveItemIdRef = useRef(props.activeItemId);
  const [descriptionDismissed, setDescriptionDismissed] = useState(false);
  const [highlightedItemId, setHighlightedItemId] = useState(props.activeItemId);
  if (highlightedItemId !== props.activeItemId) {
    setHighlightedItemId(props.activeItemId);
    setDescriptionDismissed(false);
  }

  const activeIndex = props.items.findIndex((item) => item.id === props.activeItemId);

  const onPointerHighlight = (itemId: string) => {
    pointerHighlightedItemIdRef.current = itemId;
    props.onHighlightedItemChange(itemId);
  };

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- scrolls the highlighted menu item's DOM node into view
  useLayoutEffect(() => {
    const pointerHighlightedItemId = pointerHighlightedItemIdRef.current;
    pointerHighlightedItemIdRef.current = null;
    if (!props.activeItemId || activeIndex === -1 || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(
      `[data-composer-item-id="${CSS.escape(props.activeItemId)}"]`,
    );
    if (pointerHighlightedItemId !== props.activeItemId) {
      el?.scrollIntoView({ block: "nearest" });
    }
    highlightScrollTopRef.current =
      el?.closest('[data-slot="scroll-area-viewport"]')?.scrollTop ?? null;
    // A group that arrives late moves the highlighted row without changing it.
  }, [props.activeItemId, activeIndex]);

  // Passive so the editor has published aria-controls for the new highlight in its own layout effect.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a highlight that arrives while focus is elsewhere keeps its tooltip closed
  useEffect(() => {
    const list = listRef.current;
    const arrived = previousActiveItemIdRef.current === null;
    previousActiveItemIdRef.current = props.activeItemId;
    if (!arrived || !props.activeItemId || !list) return;
    if (!isOwnFocusTarget(list, props.listId, list.ownerDocument.activeElement)) {
      setDescriptionDismissed(true);
    }
  }, [props.activeItemId, props.listId]);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a modal or outside focus must close the portaled tooltip too
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const doc = list.ownerDocument;
    const isOwn = (node: EventTarget | null) => isOwnFocusTarget(list, props.listId, node);
    const ac = new AbortController();
    const onFocusIn = (event: FocusEvent) => {
      if (!isOwn(event.target) || list.closest(HIDDEN_BY_MODAL)) return;
      const vp = list.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
      if (!vp || vp.scrollTop === highlightScrollTopRef.current) setDescriptionDismissed(false);
    };
    const onFocusOut = (event: FocusEvent) => {
      if (isOwn(event.target) && !isOwn(event.relatedTarget)) setDescriptionDismissed(true);
    };
    const observer = new MutationObserver(() => {
      if (list.closest(HIDDEN_BY_MODAL)) setDescriptionDismissed(true);
    });
    observer.observe(doc.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-hidden", "inert"],
    });
    doc.addEventListener("focusin", onFocusIn, { capture: true, signal: ac.signal });
    doc.addEventListener("focusout", onFocusOut, { capture: true, signal: ac.signal });
    return () => {
      observer.disconnect();
      ac.abort();
    };
  }, [props.listId]);

  const botSlash = props.bot && props.triggerKind === "slash-command" ? props.bot : null;
  const botSplit = splitBotSlashItems(props.items);
  const botGroups = botSlash
    ? [
        {
          key: "skills",
          label: gt`${{ name: botSlash.name }}'s skills`,
          empty: props.botSkillCount === 0,
          items: botSplit.skills,
        },
        {
          key: "commands",
          label: gt`Commands`,
          empty: false,
          items: botSplit.commands,
        },
      ].filter((group) => group.empty || group.items.length > 0)
    : [{ key: "all", label: null, empty: false, items: props.items }];
  const pendingGroup = (
    <p role="presentation" className="px-2 pt-1.5 pb-0.5 text-secondary-label text-xs">
      {props.pendingGroup?.text}
    </p>
  );

  return (
    <Command
      autoHighlight={false}
      mode="none"
      onItemHighlighted={(highlightedValue, { reason }) => {
        const itemId = typeof highlightedValue === "string" ? highlightedValue : null;
        if (reason === "pointer" && itemId !== null && itemId !== props.activeItemId) {
          onPointerHighlight(itemId);
          return;
        }
        pointerHighlightedItemIdRef.current = null;
        props.onHighlightedItemChange(itemId);
      }}
    >
      <ComposerBanner.Surface
        ref={listRef}
        className="flex min-h-0 w-full flex-col overflow-hidden pb-(--chat-composer-attachment-overlap) **:data-[slot=scroll-area-scrollbar]:data-[orientation=vertical]:my-4"
        data-composer-command-drawer="true"
        onScrollCapture={(event) => {
          // Keeping the highlighted row in view must not close the tooltip it just opened.
          if (
            event.target instanceof HTMLElement &&
            event.target.scrollTop === highlightScrollTopRef.current
          ) {
            return;
          }
          setDescriptionDismissed(true);
        }}
      >
        {props.items.length > 0 ? (
          <CommandList
            id={props.listId}
            aria-label={
              props.triggerKind ? m(LISTBOX_LABEL_BY_TRIGGER[props.triggerKind]) : undefined
            }
            className="min-h-0 scroll-pb-6"
            scrollAreaClassName="max-h-72"
          >
            {props.pendingGroup?.isLast === false ? pendingGroup : null}
            {botGroups.map((group) => (
              <CommandGroup key={group.key}>
                {group.label ? <CommandGroupLabel>{group.label}</CommandGroupLabel> : null}
                {group.empty ? (
                  <p className="px-3 py-1.5 text-secondary-label text-xs">
                    {gt`${{ name: props.bot?.name ?? "" }} has no skills yet`}{" "}
                    {props.bot && props.botEnvironmentId ? (
                      <Link
                        to="/settings/bots/$environmentId/$botId"
                        params={{ environmentId: props.botEnvironmentId, botId: props.bot.id }}
                        className="text-foreground underline underline-offset-2"
                      >
                        {gt`Add skill`}
                      </Link>
                    ) : null}
                  </p>
                ) : null}
                {group.items.map((item) => (
                  <Fragment key={item.id}>
                    {"heading" in item && item.heading ? (
                      <div role="presentation" className="px-2 pt-1.5 pb-0.5">
                        <CommandGroupLabel>{item.heading.title}</CommandGroupLabel>
                        {item.heading.note ? (
                          <p className="text-secondary-label text-xs">{item.heading.note}</p>
                        ) : null}
                      </div>
                    ) : null}
                    <ComposerCommandMenuItem
                      optionId={composerSuggestionOptionId(props.listId, item.id)}
                      item={item}
                      triggerKind={props.triggerKind}
                      resolvedTheme={props.resolvedTheme}
                      isActive={props.activeItemId === item.id}
                      descriptionDismissed={props.activeItemId === item.id && descriptionDismissed}
                      onDescriptionDismissedChange={setDescriptionDismissed}
                      onPointerHighlight={onPointerHighlight}
                      onSelect={props.onSelect}
                    />
                  </Fragment>
                ))}
              </CommandGroup>
            ))}
            {props.pendingGroup?.isLast === true ? pendingGroup : null}
          </CommandList>
        ) : (
          <div className="px-5 pt-3.5 pb-7">
            <p className="text-secondary-label text-xs">
              {props.isLoading
                ? props.triggerKind === "skill" || props.triggerKind === "slash-command"
                  ? gt`Searching workspace skills...`
                  : props.triggerKind === "pull-request"
                    ? gt`Finding pull request...`
                    : gt`Searching workspace files...`
                : (props.emptyStateText ??
                  (props.triggerKind === "skill"
                    ? gt`No skills found. Try / to browse provider commands.`
                    : props.triggerKind === "path"
                      ? gt`No matching files or folders.`
                      : gt`No matching command.`))}
            </p>
          </div>
        )}
      </ComposerBanner.Surface>
    </Command>
  );
});

const ComposerCommandMenuItem = memo(function ComposerCommandMenuItem(props: {
  optionId: string;
  item: ComposerCommandItem;
  triggerKind: ComposerTriggerKind | null;
  resolvedTheme: "light" | "dark";
  isActive: boolean;
  descriptionDismissed: boolean;
  onDescriptionDismissedChange: (dismissed: boolean) => void;
  onPointerHighlight: (itemId: string) => void;
  onSelect: (item: ComposerCommandItem) => void;
}) {
  const m = useMessages();
  const skillSourceKind =
    props.item.type === "skill" ? resolveProviderSkillSourceKind(props.item.skill) : null;
  const isSlashSkill =
    props.triggerKind === "slash-command" && props.item.type === "skill" ? props.item.skill : null;
  const pullRequestPresentation =
    props.item.type === "pull-request" ? resolvePullRequestState(props.item.pullRequest, m) : null;
  const isNumbered = props.item.type === "linear-issue" || props.item.type === "pull-request";
  const descriptionRef = useRef<HTMLSpanElement>(null);
  const [descriptionTruncated, setDescriptionTruncated] = useState(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- measures the rendered description so only cut-off text gets a tooltip
  useLayoutEffect(() => {
    const description = descriptionRef.current;
    setDescriptionTruncated(
      props.isActive && !!description && description.scrollWidth > description.clientWidth,
    );
  }, [props.isActive]);

  return (
    <CommandItem
      render={<div id={props.optionId} />}
      aria-selected={props.isActive}
      value={props.item.id}
      data-composer-item-id={props.item.id}
      active={props.isActive}
      onMouseMove={() => {
        if (!props.isActive) props.onPointerHighlight(props.item.id);
      }}
      onMouseEnter={() => {
        if (props.isActive) props.onDescriptionDismissedChange(false);
      }}
      onMouseLeave={() => {
        if (props.isActive) props.onDescriptionDismissedChange(true);
      }}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={() => {
        props.onSelect(props.item);
      }}
    >
      {props.item.type === "path" ? (
        <PierreEntryIcon
          pathValue={props.item.path}
          kind={props.item.pathKind}
          theme={props.resolvedTheme}
        />
      ) : null}
      {props.item.type === "bot" ? (
        <BotFace environmentId={props.item.environmentId} bot={props.item.bot} size={20} />
      ) : null}
      {props.item.type === "thread" ? (
        <MessagesSquareIcon aria-hidden="true" className="size-4 shrink-0 text-secondary-label" />
      ) : null}
      {props.item.type === "environment" ? (
        <EnvironmentMachineIcon
          kind={props.item.machine}
          aria-hidden="true"
          className="size-4 shrink-0 text-secondary-label"
        />
      ) : null}
      {props.item.type === "model" ? (
        <ProviderInstanceIcon
          driverKind={props.item.driverKind}
          displayName={props.item.providerDisplayName}
          acpRegistryAgentId={props.item.acpRegistryAgentId}
          acpRegistryIconUrl={props.item.acpRegistryIconUrl}
          className="size-4 shrink-0"
          iconClassName="size-4"
        />
      ) : null}
      {props.item.type === "linear-issue" ? (
        <LinearIcon aria-hidden className="size-4 shrink-0 text-linear" />
      ) : null}
      {pullRequestPresentation ? (
        <pullRequestPresentation.Icon
          role="img"
          aria-label={pullRequestPresentation.label}
          className={cn("size-4 shrink-0", pullRequestPresentation.toneClassName)}
        />
      ) : null}
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className={cn(
            "min-w-0 max-w-[45%] shrink-0 truncate font-sans text-xs font-medium",
            // Found by its number, told by its title.
            isNumbered && "min-w-11 font-normal text-secondary-label",
          )}
        >
          {isSlashSkill ? (
            <>
              <span className="text-secondary-label">/skill:</span>
              {formatProviderSkillDisplayName(isSlashSkill)}
            </>
          ) : (
            props.item.label
          )}
        </span>
        <Tooltip open={descriptionTruncated && !props.descriptionDismissed}>
          <TooltipTrigger
            tabIndex={-1}
            render={
              <span
                ref={descriptionRef}
                className={cn(
                  "min-w-0 flex-1 truncate text-left text-xs",
                  !isNumbered && "text-secondary-label",
                )}
              />
            }
          >
            {props.item.description}
          </TooltipTrigger>
          <TooltipPopup>{props.item.description}</TooltipPopup>
        </Tooltip>
        {skillSourceKind ? (
          <SkillSourceBadge
            kind={skillSourceKind}
            showSkillSuffix={props.triggerKind === "skill"}
          />
        ) : null}
        {props.item.type === "linear-issue" && props.item.issue.status ? (
          <span className="flex max-w-[35%] shrink-0 items-center gap-1.5 text-secondary-label text-xs">
            <LinearStatusIcon
              type={props.item.issue.status.type}
              color={props.item.issue.status.color}
            />
            <span className="truncate">{props.item.issue.status.name}</span>
          </span>
        ) : null}
        {pullRequestPresentation ? (
          // The icon already says it aloud.
          <span aria-hidden className="shrink-0 text-secondary-label text-xs">
            {pullRequestPresentation.label}
          </span>
        ) : null}
      </span>
    </CommandItem>
  );
});

export function composerSuggestionOptionId(listId: string, itemId: string): string {
  // JSON escapes lone UTF-16 surrogates before URI encoding without losing identity.
  return `${listId}-${encodeURIComponent(JSON.stringify(itemId))}`;
}

const LISTBOX_LABEL_BY_TRIGGER: Record<ComposerTriggerKind, string> = {
  path: msg("Files and folders"),
  "pull-request": msg("Pull requests"),
  "slash-command": msg("Commands"),
  skill: msg("Skills"),
};

const SKILL_SOURCE_ICON_BY_KIND: Record<ProviderSkillSourceKind, IconComponent> = {
  app: BlocksIcon,
  repo: FolderIcon,
  project: FolderIcon,
  personal: UserRoundIcon,
  system: SettingsIcon,
  other: PackageIcon,
};

const SKILL_SOURCE_LABEL_BY_KIND: Record<
  ProviderSkillSourceKind,
  { readonly label: string | Msg; readonly skillLabel: string }
> = {
  app: {
    label: msg({ context: "skill source badge" })`App`,
    skillLabel: msg("App Skill"),
  },
  repo: {
    label: msg({ context: "skill source badge" })`Repo`,
    skillLabel: msg("Repo Skill"),
  },
  project: {
    label: msg({ context: "skill source badge" })`Project`,
    skillLabel: msg("Project Skill"),
  },
  personal: {
    label: msg({ context: "skill source badge" })`Personal`,
    skillLabel: msg("Personal Skill"),
  },
  system: {
    label: msg({ context: "skill source badge" })`System`,
    skillLabel: msg("System Skill"),
  },
  other: {
    label: msg({ context: "skill source badge" })`Provider`,
    skillLabel: msg("Provider Skill"),
  },
};

function SkillSourceBadge(props: { kind: ProviderSkillSourceKind; showSkillSuffix: boolean }) {
  const m = useMessages();
  const Icon = SKILL_SOURCE_ICON_BY_KIND[props.kind];
  const labels = SKILL_SOURCE_LABEL_BY_KIND[props.kind];
  return (
    <Badge className="ms-auto" variant="secondary">
      <Icon aria-hidden="true" className="text-current" />
      {m(props.showSkillSuffix ? labels.skillLabel : labels.label)}
    </Badge>
  );
}
