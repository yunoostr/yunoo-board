import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import {
  automationBots,
  type AutomationCall,
  automationCall,
  type AutomationsByBot,
  type AutomationSection,
  callsOnce,
  codeWorkflowCalls,
  findBot,
  type FoundBot,
  nameUnderBot,
} from "@yunoo/client-runtime/state/automations-by-bot";
import { type ThreadDotState, threadDotLabel } from "@yunoo/client-runtime/state/thread-dot";
import type { CodeWorkflow } from "@yunoo/client-runtime/workflows";
import type { EnvironmentId } from "@yunoo/contracts";
import { part, plural, T, useGT, useLocale, useMessages, Var } from "gt-react";
import { BotIcon, BotOffIcon, ChevronDownIcon, WorkflowIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useAutomationListStore } from "~/automationListStore";
import { cn } from "~/lib/utils";
import { useKnownBots } from "~/state/bots";
import { useWorkflowFilesToAllow } from "~/state/codeWorkflows";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { useAutomationInbox } from "~/state/inbox";
import { useLinkedMachines } from "~/state/linkedMachines";
import { StillBotAvatar } from "../bots/BotAvatar";
import { CatalogSection } from "../catalog/Catalog";
import { ThreadDot } from "../ThreadDot";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useFarBotText } from "./AutomationBotStep";
import { CodeWorkflowRow } from "./CodeWorkflowRows";

/** What the row of an automation says differently under the heading of its bot. */
export interface UnderHeading {
  /** Its name, without the bot's in front. */
  readonly name: string;
  /** The other bots it wakes. */
  readonly others: ReactNode;
}

interface ListedCode {
  readonly environmentId: EnvironmentId;
  readonly hasLatestRuns: boolean;
  readonly code: CodeWorkflow;
}

function BotFace(props: { readonly found: FoundBot; readonly size: number }) {
  const { found, size } = props;
  if (found.state === "known")
    return <StillBotAvatar environmentId={found.environmentId} bot={found.bot} size={size} />;
  const Icon = found.state === "deleted" ? BotOffIcon : BotIcon;
  return <Icon aria-hidden className="size-5 shrink-0" />;
}

/** A bot's name; one not known here is just a bot, and its machine says the rest. */
function useBotName() {
  const gt = useGT();
  return (found: FoundBot) =>
    found.state === "known"
      ? found.bot.name
      : found.state === "deleted"
        ? gt`Deleted bot`
        : gt`A bot`;
}

/** The bots an automation wakes after the first, whose section it is in. */
function OtherBots(props: { readonly others: ReadonlyArray<FoundBot> }) {
  const nameOf = useBotName();
  const [first, ...more] = props.others;
  if (first === undefined) return null;
  const face = (
    <span className="flex items-center gap-1.5">
      <BotFace found={first} size={20} />
      <span className="max-w-28 truncate">{nameOf(first)}</span>
    </span>
  );
  const said = (
    <T>
      with <Var>{face}</Var>
    </T>
  );
  const className = "flex items-center gap-1.5 text-sm text-muted-foreground";
  if (more.length === 0) return <span className={className}>{said}</span>;
  const names = more.map(nameOf).join(", ");
  return (
    <SharedTooltipTrigger render={<span className={className} />} label={names}>
      {said}
      <span aria-hidden>{`+${more.length}`}</span>
      <span className="sr-only">{names}</span>
    </SharedTooltipTrigger>
  );
}

/**
 * Where a section's bot lives, when that is not the machine this app is on or when an automation of
 * the section cannot reach it.
 */
function BotMachine(props: {
  readonly found: FoundBot;
  readonly entries: ReadonlyArray<EnvironmentAutomation>;
  readonly isSeveral: boolean;
}) {
  const home = props.found.environmentId;
  const from = props.entries.find(({ environmentId }) => environmentId !== home)?.environmentId;
  const far = useLinkedMachines(from ?? home, from === undefined ? [] : [home]).get(home);
  const farText = useFarBotText();
  const isPrimary = usePrimaryEnvironmentId() === home;
  const label = useEnvironments().environments.find(
    ({ environmentId }) => environmentId === home,
  )?.label;
  const machine = label ?? far?.name ?? null;
  if (far !== undefined && (far.isOff || far.isUnlinked || (machine === null && !isPrimary))) {
    return farText({ ...far, machine, bot: undefined, isGone: false }).line;
  }
  return isPrimary || (!props.isSeveral && from === undefined) ? null : machine;
}

const dotOf = (dot: AutomationCall): ThreadDotState => ({ dot, detail: null, connection: null });

function SectionHeading(props: {
  readonly section: AutomationSection;
  readonly count: number;
  readonly calls: ReadonlyArray<AutomationCall>;
  readonly isOpen: boolean;
  /** Null while a search holds every section open. */
  readonly onToggle: (() => void) | null;
  readonly isSeveral: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const nameOf = useBotName();
  const { count, isOpen, onToggle, section } = props;
  const content = (
    <>
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center text-muted-foreground"
      >
        {section.kind === "bot" ? (
          <BotFace found={section.found} size={32} />
        ) : section.kind === "deleted" ? (
          <BotOffIcon className="size-5" />
        ) : (
          <WorkflowIcon className="size-5" />
        )}
      </span>
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate text-base font-semibold">
          {section.kind === "bot"
            ? nameOf(section.found)
            : section.kind === "deleted"
              ? gt`Deleted bot`
              : gt({ context: "heading of the automations that wake no bot" })`No bot`}
        </span>
        {section.kind === "bot" ? (
          <span className="truncate text-xs font-normal text-muted-foreground empty:hidden">
            <BotMachine
              found={section.found}
              entries={section.entries}
              isSeveral={props.isSeveral}
            />
          </span>
        ) : null}
        <span aria-hidden className="text-sm font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
        <span className="sr-only">
          {gt`${plural(
            { count },
            {
              one: part`${{ count }} automation`,
              other: part`${{ count }} automations`,
            },
          )}`}
        </span>
        {onToggle === null ? null : (
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3.5 shrink-0 text-muted-foreground", !isOpen && "-rotate-90")}
          />
        )}
      </span>
      {isOpen ? null : (
        <span className="ms-auto flex shrink-0 items-center gap-4 text-sm font-normal text-muted-foreground">
          {props.calls.map((call) => {
            const label = threadDotLabel(dotOf(call), m);
            return (
              <span key={call} className="flex items-center gap-1.5">
                <span aria-hidden className="flex">
                  <ThreadDot state={dotOf(call)} label={label} />
                </span>
                <span className="max-sm:sr-only">{label}</span>
              </span>
            );
          })}
        </span>
      )}
    </>
  );
  const className = "flex w-full items-center gap-4 rounded-xl px-2 py-2 text-start";
  return (
    <h2
      className={
        isOpen
          ? // Stays in view under the fade at the top of the page, and hides the rows that pass there.
            "sticky top-[var(--workspace-titlebar-scroll-fade-height)] z-10 bg-background before:absolute before:inset-x-0 before:bottom-full before:h-[var(--workspace-titlebar-scroll-fade-height)] before:bg-background"
          : // Over what the open heading after it hides.
            "relative z-20"
      }
    >
      {onToggle === null ? (
        <span className={className}>{content}</span>
      ) : (
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={onToggle}
          className={cn(
            className,
            "outline-none hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          )}
        >
          {content}
        </button>
      )}
    </h2>
  );
}

/** The automations under the bot that does them; those with none, and the code, come last. */
export function AutomationsByBotList(props: {
  readonly list: AutomationsByBot;
  readonly code: ReadonlyArray<ListedCode>;
  /** The lines of the workflow files, which may turn out to be nothing. */
  readonly files: ReactNode;
  /** The machines of those that are stopped until a person allows them. */
  readonly stoppedFiles: ReadonlyArray<EnvironmentId>;
  readonly isSeveral: boolean;
  /** Every section is open: a result is never behind a folded one. */
  readonly isSearching: boolean;
  readonly labelOf: (id: EnvironmentId) => string;
  readonly renderRow: (
    entry: EnvironmentAutomation,
    machine: string | undefined,
    under?: UnderHeading,
  ) => ReactNode;
}) {
  const gt = useGT();
  const locale = useLocale();
  const known = useKnownBots();
  const primary = usePrimaryEnvironmentId();
  const { collapsed, toggle } = useAutomationListStore();
  const inbox = useAutomationInbox().waiting;
  const toAllow = useWorkflowFilesToAllow();
  const { code, isSeveral, labelOf } = props;
  const { rest, sections } = props.list;
  const shown: ReadonlyArray<AutomationSection> =
    code.length === 0 || sections.some(({ kind }) => kind === "none")
      ? sections
      : [...sections, { key: "none", kind: "none", entries: [] }];
  const hasNone = shown.some(({ kind }) => kind === "none");
  const machineOf = (id: EnvironmentId) => (isSeveral && id !== primary ? labelOf(id) : undefined);
  const rowIn = (section: AutomationSection, entry: EnvironmentAutomation) => {
    const { automation, environmentId } = entry;
    const found = section.kind === "bot" ? section.found : null;
    return props.renderRow(
      entry,
      found === null
        ? machineOf(environmentId)
        : found.environmentId === environmentId
          ? undefined
          : gt`runs on ${{ machine: labelOf(environmentId) }}`,
      {
        name:
          found?.state === "known"
            ? nameUnderBot(automation.name, found.bot.name, locale)
            : automation.name,
        others: (
          <OtherBots
            others={(automationBots(entry) ?? []).slice(1).map((ref) => findBot(known, ref))}
          />
        ),
      },
    );
  };
  return (
    <>
      <div className="flex flex-col empty:hidden">
        {shown.map((section) => {
          const isOpen = props.isSearching || !collapsed.includes(section.key);
          const ownCode = section.kind === "none" ? code : [];
          return (
            <section key={section.key} className={cn(isOpen && "not-last:mb-6")}>
              <SectionHeading
                section={section}
                count={section.entries.length + ownCode.length}
                calls={callsOnce([
                  ...section.entries.map((entry) => automationCall(entry, inbox)),
                  ...ownCode.flatMap((each) => codeWorkflowCalls(each.code)),
                  // They wait for a person's yes, which is an answer too.
                  section.kind === "none" && props.stoppedFiles.some((id) => toAllow.includes(id))
                    ? "input"
                    : null,
                ])}
                isOpen={isOpen}
                onToggle={props.isSearching ? null : () => toggle(section.key)}
                isSeveral={isSeveral}
              />
              {isOpen ? (
                // Reached with the keyboard, a row stops below the heading that stays in view.
                <ul className="[&_button]:scroll-mt-20 [&>li:last-child>div]:border-b-0">
                  {section.entries.map((entry) => rowIn(section, entry))}
                  {ownCode.map((entry) => (
                    <CodeWorkflowRow
                      key={`${entry.environmentId}/code/${entry.code.workflow.name}`}
                      {...entry}
                      machine={machineOf(entry.environmentId)}
                    />
                  ))}
                  {section.kind === "none" ? props.files : null}
                </ul>
              ) : null}
            </section>
          );
        })}
      </div>
      {rest.length === 0 ? null : (
        <CatalogSection
          title={shown.length === 0 ? <T>Your automations</T> : <T>Other automations</T>}
          count={rest.length}
        >
          <ul className="[&>li:last-child>div]:border-b-0">
            {rest.map((entry) =>
              props.renderRow(entry, isSeveral ? labelOf(entry.environmentId) : undefined),
            )}
          </ul>
        </CatalogSection>
      )}
      {hasNone ? null : (
        <ul className="empty:hidden [&>li:last-child>div]:border-b-0">{props.files}</ul>
      )}
    </>
  );
}
