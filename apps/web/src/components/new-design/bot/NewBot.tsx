import { botLineMessage, type BotMood, botThreads } from "@yunoo/client-runtime/state/botStatus";
import { spaceRefOfBot } from "@yunoo/client-runtime/state/open-space";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { BotIcon, CheckIcon, ChevronDownIcon, PlusIcon, ServerIcon, ShapesIcon } from "~/icons";
import { type ReactNode, useId, useState } from "react";

import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useSkillLibrary } from "~/state/bots";
import { useVisibleThreadShells } from "~/state/entities";
import { useSpaceView } from "~/state/spaces";
import { type NewBotProps, useNewBot } from "../../bots/useNewBot";
import { useBotMood } from "../../sidebar/useBotMood";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../../ui/menu";
import { SidebarInset } from "../../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { FrameTopRow } from "../appFrameSlots";
import { useLastActive } from "../BotBarRow";
import { FlatDraftFace, FlatFace } from "../FlatFace";
import { PageButton } from "../PageButton";
import { PageInput } from "../PageInput";
import { Panel } from "../Panel";
import { Segments } from "../Segments";
import { useBotNews } from "../useBotNews";
import { Block, BlockAction, FRAMED_ROW_CLASS, FramedList, FramedText } from "./Block";
import { FaceChoices, FaceTools } from "./FaceChoices";

/** How many skills show before the person asks for the others. */
const SKILLS_SHOWN = 12;

type NewBotState = ReturnType<typeof useNewBot>;

/** The skills the bot can start with: those of its template, then those of its machine. */
function useStartingSkills(bot: NewBotState) {
  const library = useSkillLibrary(bot.environmentId);
  // A skill found only in a bot's own folder is that bot's.
  const shared = (library.data ?? []).filter((skill) =>
    skill.versions.some((version) => version.botId === undefined),
  );
  const written = bot.template?.skills ?? [];
  const isOn = (name: string) =>
    bot.draft.pickedSkills[name] ?? written.some((skill) => (skill.name as string) === name);
  const inLibrary = (name: string) => shared.some((skill) => skill.name === name);
  return {
    skills: [
      ...written.map((skill) => ({ name: skill.name as string, description: skill.description })),
      ...shared
        .filter((skill) => !written.some((own) => (own.name as string) === skill.name))
        .map(({ name, description }) => ({ name, description })),
    ],
    /** Why the machine's skills are not here; null when they are, or on their way. */
    error: library.data === null ? library.error : null,
    loading: library.data === null && library.error === null,
    isOn,
    toggle: (name: string) => bot.pickSkill(name, !isOn(name)),
    /** What the machine has is given; the rest of the template is written for the bot. */
    chosen: {
      give: shared.flatMap(({ name }) => (isOn(name) ? [name] : [])),
      write: written.filter(({ name }) => isOn(name) && !inLibrary(name)),
    },
  };
}

function StartingSkills(props: {
  readonly starting: ReturnType<typeof useStartingSkills>;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { error, loading, skills, isOn, toggle } = props.starting;
  const [all, setAll] = useState(false);
  if (skills.length === 0 && !loading && error === null) return null;
  // One that is on always shows: it is part of what the person is about to create.
  const shown = skills.filter((skill, index) => all || index < SKILLS_SHOWN || isOn(skill.name));
  const others = skills.length - shown.length;
  return (
    <Block
      title={gt`What it will know how to do`}
      action={<span className="text-xs text-nd-text-faint">{gt`From your Atelier`}</span>}
    >
      {error === null ? null : <p className="mb-2 text-nd-text-muted">{error}</p>}
      <div className="flex min-h-7 flex-wrap gap-1.5">
        {shown.map((skill) => {
          const on = isOn(skill.name);
          return (
            <Tooltip key={skill.name}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-pressed={on}
                    disabled={props.disabled}
                    onClick={() => toggle(skill.name)}
                    className={cn(
                      "flex h-7 max-w-full cursor-pointer items-center gap-1.5 rounded-nd-control border border-nd-line ps-2 pe-2.5 text-nd-control text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50",
                      on && "border-nd-line-selected bg-nd-selected-in-panel text-nd-text",
                    )}
                  />
                }
              >
                {on ? (
                  <CheckIcon aria-hidden className="size-3 shrink-0" />
                ) : (
                  <PlusIcon aria-hidden className="size-3 shrink-0" />
                )}
                <span className="truncate">{skill.name}</span>
              </TooltipTrigger>
              <TooltipPopup className="max-w-80">{skill.description}</TooltipPopup>
            </Tooltip>
          );
        })}
        {others === 0 ? null : (
          <PageButton onClick={() => setAll(true)}>{gt`Show ${{ count: others }} more`}</PageButton>
        )}
      </div>
    </Block>
  );
}

/** A line that says where the bot will live, and lets the person say otherwise when it can. */
function PlaceRow<Id extends string>(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly value: Id;
  readonly name: string | null;
  /** Null when there is nothing to choose. */
  readonly options: ReadonlyArray<{
    readonly id: Id;
    readonly name: string;
    /** Why it cannot be chosen. */
    readonly refused?: string | undefined;
  }> | null;
  readonly disabled: boolean;
  readonly onChange: (id: Id) => void;
}) {
  const row = (
    <>
      {props.icon}
      <FramedText title={props.label} />{" "}
      <span className="max-w-3/5 truncate text-xs text-nd-text-faint">{props.name}</span>
    </>
  );
  if (props.options === null) {
    return <li className="flex h-10 items-center gap-2.5 px-3.5">{row}</li>;
  }
  return (
    <li>
      <Menu>
        <MenuTrigger
          disabled={props.disabled}
          render={<button type="button" className={cn(FRAMED_ROW_CLASS, "h-10")} />}
        >
          {row}
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-nd-text-muted" />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuRadioGroup value={props.value} onValueChange={(next: Id) => props.onChange(next)}>
            {props.options.map((option) => (
              <MenuRadioItem
                key={option.id}
                value={option.id}
                disabled={option.refused !== undefined}
                closeOnClick
              >
                <span className="block truncate">{option.name}</span>
                {option.refused === undefined ? null : (
                  <span className="block text-xs">{option.refused}</span>
                )}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
    </li>
  );
}

/** Its machine and its space, each shown only when there are several. */
function Home({ bot }: { readonly bot: NewBotState }) {
  const gt = useGT();
  const { born, creating, environmentId, environmentLabel, showEnvironment } = bot;
  if (!showEnvironment && born === null) return null;
  return (
    <Block title={gt`Where it lives`}>
      <FramedList>
        {!showEnvironment || environmentId === null ? null : (
          <PlaceRow
            icon={<ServerIcon aria-hidden className="size-4 shrink-0 text-nd-text-muted" />}
            label={gt`Machine`}
            value={environmentId}
            name={environmentLabel}
            options={
              bot.showChoice
                ? bot.options.map((option) => ({
                    id: option.environmentId,
                    name: option.label,
                    refused: option.canCreate
                      ? undefined
                      : gt`You can't create bots on ${{ environment: option.label }}.`,
                  }))
                : null
            }
            disabled={creating}
            onChange={(next) => bot.change({ environmentId: next })}
          />
        )}
        {born === null ? null : (
          <PlaceRow
            icon={<ShapesIcon aria-hidden className="size-4 shrink-0 text-nd-text-muted" />}
            label={gt({ context: "a set of bots" })`Space`}
            value={born.space.id}
            name={born.space.name}
            options={born.spaces}
            disabled={creating}
            onChange={bot.chooseSpace}
          />
        )}
      </FramedList>
      {showEnvironment ? (
        <p className="mt-2 text-xs text-nd-text-faint">
          {gt`Its folder, its threads and its messages stay on this machine.`}
        </p>
      ) : null}
      {showEnvironment && bot.lacksProvider ? (
        <p role="status" className="mt-2 text-xs text-warning-foreground">
          {gt`Claude, Codex and OhMyPi aren't set up on ${{ environment: environmentLabel ?? "" }}. ${{ bot: bot.name === "" ? gt`This bot` : bot.name }} won't be able to take tasks until one is.`}
        </p>
      ) : null}
    </Block>
  );
}

/** A row as the bar draws it, only to look at. */
function BarSample(props: {
  readonly face: ReactNode;
  readonly name: string;
  readonly line: string;
  readonly time?: string;
  readonly className: string;
}) {
  return (
    <div
      className={cn(
        "flex h-14.5 items-center gap-2.5 rounded-nd-item border border-transparent ps-2.75 pe-2.5",
        props.className,
      )}
    >
      {props.face}
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <div className="flex h-5 items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm leading-5 font-semibold">
            {props.name}
          </span>
          <span className="shrink-0 text-xs text-nd-text-faint tabular-nums">{props.time}</span>
        </div>
        <span className="truncate text-xs text-nd-text-muted">{props.line}</span>
      </div>
    </div>
  );
}

function TeammateSample(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const { bot, environmentId } = props;
  const threads = botThreads(useVisibleThreadShells(), environmentId, bot.id);
  const news = useBotNews(threads);
  const mood = useBotMood(threads);
  return (
    <BarSample
      face={<FlatFace still environmentId={environmentId} bot={bot} mood={mood} size={36} />}
      name={bot.name}
      line={botLineMessage(
        { message: news.message, role: bot.role, hasLead: false },
        useMessages(),
      )}
      time={useLastActive(news.at)}
      className="opacity-50"
    />
  );
}

/** The bot as it will be: its face in each mood, and its row in the bar. */
function Portrait({ bot }: { readonly bot: NewBotState }) {
  const gt = useGT();
  const [mood, setMood] = useState<BotMood>("idle");
  const { draft, environmentId, team } = bot;
  const spaces = useSpaceView();
  const { born } = bot;
  // The bar shows one space at a time.
  const teammate = team.find(
    ({ id }) =>
      born === null ||
      environmentId === null ||
      spaceRefOfBot(spaces, environmentId, id)?.spaceId === born.space.id,
  );
  return (
    <div className="min-w-0 self-start @3xl:sticky @3xl:top-0">
      <div className="mb-2 flex flex-col items-center gap-5 rounded-nd-panel border border-nd-line px-3 pt-7 pb-3">
        <FlatDraftFace draft={draft} mood={mood} size={136} />
        <Segments
          label={gt`See its moods`}
          value={mood}
          options={[
            { value: "idle", label: gt({ context: "mood of a bot" })`Idle` },
            { value: "working", label: gt({ context: "mood of a bot" })`Working` },
            { value: "waiting", label: gt({ context: "mood of a bot" })`Your turn` },
            { value: "done", label: gt({ context: "mood of a bot" })`Done` },
          ]}
          tight
          onValueChange={setMood}
        />
      </div>
      <FaceTools choice={bot.choice} hasPhoto={draft.photo !== null} disabled={bot.disabled} />
      <div aria-hidden>
        <p className="mt-6 mb-2 text-xs text-nd-text-faint">{gt`In the bar`}</p>
        <div className="rounded-nd-panel border border-nd-line p-1.5">
          {teammate === undefined || environmentId === null ? null : (
            <TeammateSample environmentId={environmentId} bot={teammate} />
          )}
          <BarSample
            face={<FlatDraftFace draft={draft} mood={mood} size={36} />}
            name={bot.name === "" ? gt`New bot` : bot.name}
            line={draft.role.trim() === "" ? gt`Its role` : draft.role}
            className="border-nd-line-selected bg-nd-selected-in-panel"
          />
        </div>
      </div>
    </div>
  );
}

/** Creating a bot: its name, its role, its face, and what it starts with. */
export function NewBot(props: NewBotProps) {
  const gt = useGT();
  const id = useId();
  const navigate = useNavigate();
  const router = useRouter();
  const bot = useNewBot(props);
  const starting = useStartingSkills(bot);
  const { change, choice, creating, disabled, draft, name } = bot;
  const title = bot.isFirst ? gt`Your first bot` : gt`New bot`;
  return (
    <SidebarInset {...workspaceAreaProps("bots", 1)} panels>
      <FrameTopRow>
        <div className="flex h-(--nd-top-row-height) items-center">
          <span className="flex h-(--nd-control-height) items-center rounded-nd-control border border-nd-line-selected bg-nd-selected px-2.5 text-nd-control text-nd-text">
            {gt`New bot`}
          </span>
        </div>
      </FrameTopRow>
      <Panel className="flex-1">
        {bot.loaded ? (
          <form
            className="flex min-h-0 flex-1 flex-col text-nd-body text-nd-text"
            onSubmit={(event) => {
              event.preventDefault();
              if (name !== "") void bot.submit(starting.chosen);
            }}
          >
            <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
              <div className="@container mx-auto w-full max-w-(--nd-page-width) p-8 max-md:p-4">
                <header className="mb-7 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h1 className="text-xl font-semibold">{title}</h1>
                    <p className="text-nd-text-muted">
                      {gt`Give it a name and a role, then pick its face.`}
                    </p>
                  </div>
                  {bot.template === null ? (
                    <PageButton disabled={disabled} onClick={bot.startFromLead}>
                      <BotIcon aria-hidden />
                      {gt`Start from the team lead`}
                    </PageButton>
                  ) : null}
                </header>
                <div className="grid gap-x-10 gap-y-7 @3xl:grid-cols-[minmax(0,1fr)_16rem]">
                  <div className="@container min-w-0">
                    <div className="mb-7 grid gap-3 @md:grid-cols-2">
                      <div>
                        <label htmlFor={`${id}-name`} className="mb-1.5 block text-nd-text-muted">
                          {gt`Name`}
                        </label>
                        <PageInput
                          id={`${id}-name`}
                          value={draft.name}
                          maxLength={64}
                          autoFocus
                          disabled={disabled}
                          onChange={(event) => change({ name: event.target.value })}
                        />
                      </div>
                      <div>
                        <label htmlFor={`${id}-role`} className="mb-1.5 block text-nd-text-muted">
                          {gt`Role`}
                        </label>
                        <PageInput
                          id={`${id}-role`}
                          value={draft.role}
                          maxLength={120}
                          placeholder={gt`For example: SEO expert`}
                          disabled={disabled}
                          onChange={(event) => change({ role: event.target.value })}
                        />
                      </div>
                    </div>
                    {bot.template === null ? null : (
                      <p className="mb-7 flex flex-wrap items-center gap-x-3 gap-y-1 text-nd-text-muted">
                        <span>{gt`It will also get the team lead's instructions.`}</span>
                        <BlockAction disabled={disabled} onClick={bot.dropLead}>
                          {gt`Remove them`}
                        </BlockAction>
                      </p>
                    )}
                    <FaceChoices
                      look={draft}
                      worn={draft.photo === null}
                      disabled={disabled}
                      team={bot.team}
                      onChange={choice.wear}
                    />
                    <StartingSkills starting={starting} disabled={disabled} />
                    <Home bot={bot} />
                  </div>
                  <Portrait bot={bot} />
                </div>
              </div>
            </div>
            <footer className="shrink-0 border-t border-nd-line">
              <div className="mx-auto flex min-h-13 w-full max-w-(--nd-page-width) items-center gap-1.5 px-8 py-2 max-md:px-4">
                {choice.error === null ? (
                  <p className="min-w-0 flex-1 truncate text-nd-text-muted">
                    {name === ""
                      ? gt`It needs a name.`
                      : bot.born === null
                        ? null
                        : gt`${{ name }} will be in the space ${{ space: bot.born.space.name }}.`}
                  </p>
                ) : (
                  <p role="alert" className="min-w-0 flex-1 text-destructive-foreground">
                    {choice.error}
                  </p>
                )}
                <PageButton
                  disabled={creating}
                  onClick={() =>
                    router.history.canGoBack()
                      ? router.history.back()
                      : void navigate({ to: "/bots" })
                  }
                >
                  {gt`Cancel`}
                </PageButton>
                <PageButton
                  primary
                  type="submit"
                  className="min-w-0 shrink"
                  disabled={bot.environmentId === null || name === ""}
                  aria-disabled={creating}
                >
                  <span className="truncate">
                    {name === "" ? gt`Create the bot` : gt`Create ${{ name }}`}
                  </span>
                </PageButton>
              </div>
            </footer>
          </form>
        ) : null}
      </Panel>
    </SidebarInset>
  );
}
