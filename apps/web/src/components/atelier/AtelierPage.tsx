import { Link, useNavigate } from "@tanstack/react-router";
import {
  type Bot,
  type EnvironmentId,
  SKILL_CATEGORIES,
  type SkillCategory,
  type SkillLibraryEntry,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import {
  CodeIcon,
  DatabaseIcon,
  FolderIcon,
  ImageIcon,
  ListFilterIcon,
  ListTodoIcon,
  PenLineIcon,
  SearchIcon,
  ShapesIcon,
  ShieldIcon,
  SmartphoneIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { useBotsOf, useSkillLibrary } from "~/state/bots";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { StillBotAvatar } from "../bots/BotAvatar";
import { BotStack } from "../catalog/BotStack";
import {
  CatalogCategories,
  CatalogColumns,
  CatalogHeader,
  CatalogPage,
  CatalogRow,
  CatalogSection,
} from "../catalog/Catalog";
import { ClaudeAI, OpenAI } from "../Icons";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { WorkspaceBreadcrumbItem, WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";
import {
  filterSkills,
  givenToNone,
  isFiltered,
  mostUsed,
  NO_FILTER,
  type SkillFilter,
  sortedByName,
} from "./atelierSkills.logic";

export type AtelierView = "used" | "unused" | SkillCategory;

export interface AtelierSearch {
  readonly q?: string | undefined;
  readonly view?: AtelierView | undefined;
}

const HOME_USED = 12;
const HOME_UNUSED = 8;
const SOURCES = ["claude", "plugin", "agents", "codex", "omp", "project", "bot"] as const;

const CATEGORY_ICONS: Record<SkillCategory, ReactNode> = {
  code: <CodeIcon />,
  projects: <ListTodoIcon />,
  writing: <PenLineIcon />,
  design: <ImageIcon />,
  data: <DatabaseIcon />,
  security: <ShieldIcon />,
  research: <SearchIcon />,
  mobile: <SmartphoneIcon />,
  other: <ShapesIcon />,
};

function useCategoryLabels(): Record<SkillCategory, string> {
  const gt = useGT();
  return {
    code: gt`Code and servers`,
    projects: gt`Tickets and projects`,
    writing: gt({ context: "category of skills" })`Writing`,
    design: gt`Design and video`,
    data: gt({ context: "category of skills" })`Data`,
    security: gt({ context: "category of skills" })`Security`,
    research: gt({ context: "category of skills" })`Research`,
    mobile: gt({ context: "category of skills" })`Mobile`,
    other: gt({ context: "category of skills" })`Other`,
  };
}

function useSourceLabels(): Record<(typeof SOURCES)[number], string> {
  const gt = useGT();
  return {
    claude: "Claude Code",
    plugin: gt`Plugins`,
    agents: gt({ context: "skills in the shared .agents folder" })`Shared`,
    codex: "Codex",
    omp: "Oh My Pi",
    project: gt({ context: "skills found in project folders" })`Projects`,
    bot: gt`Written for a bot`,
  };
}

/** The agent a skill was written for, or the bot that owns it. */
function SkillIcon(props: {
  readonly skill: SkillLibraryEntry;
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyMap<string, Bot>;
}) {
  const first = props.skill.versions[0];
  const owner = first?.botId === undefined ? undefined : props.bots.get(first.botId);
  return (
    <span className="flex size-[34px] shrink-0 items-center justify-center rounded-xl border bg-card [&>svg]:size-[17px]">
      {owner ? (
        <StillBotAvatar environmentId={props.environmentId} bot={owner} size={24} />
      ) : first?.origin === "codex" ? (
        <OpenAI aria-hidden />
      ) : first?.origin === "claude" || first?.origin === "plugin" ? (
        <ClaudeAI aria-hidden />
      ) : (
        <FolderIcon aria-hidden className="text-muted-foreground" />
      )}
    </span>
  );
}

function SkillRow(props: {
  readonly skill: SkillLibraryEntry;
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyMap<string, Bot>;
}) {
  const gt = useGT();
  const { skill } = props;
  const count = skill.versions.length;
  const ownerId = skill.versions.length === 1 ? skill.versions[0]?.botId : undefined;
  const ownerName = ownerId === undefined ? undefined : props.bots.get(ownerId)?.name;
  const broken = skill.versions.find((version) => version.broken !== undefined)?.broken;
  const note =
    broken === "unreadable"
      ? gt`SKILL.md unreadable`
      : broken === "too-large"
        ? gt`SKILL.md header too long`
        : broken !== undefined
          ? gt`SKILL.md header unreadable`
          : count > 1
            ? gt`${{ count }} versions`
            : ownerName === undefined
              ? undefined
              : gt`for ${{ name: ownerName }}`;
  return (
    <CatalogRow
      icon={<SkillIcon skill={skill} environmentId={props.environmentId} bots={props.bots} />}
      name={skill.name}
      note={note}
      description={skill.description}
      trailing={
        <BotStack
          environmentId={props.environmentId}
          bots={skill.botIds.flatMap((id) => {
            const bot = props.bots.get(id);
            return bot === undefined ? [] : [bot];
          })}
        />
      }
    />
  );
}

function SkillFilterMenu(props: {
  readonly filter: SkillFilter;
  readonly onChange: (filter: SkillFilter) => void;
  readonly sources: ReadonlyArray<(typeof SOURCES)[number]>;
  readonly bots: ReadonlyArray<Bot>;
  readonly environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const sourceLabels = useSourceLabels();
  const { filter } = props;
  const option = (label: string, checked: boolean, onChange: (checked: boolean) => void) => (
    <label key={label} className="flex cursor-pointer items-center gap-2.5 py-1.5 text-sm">
      <Checkbox checked={checked} onCheckedChange={onChange} />
      {label}
    </label>
  );
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant={isFiltered(filter) ? "secondary" : "ghost"}
            size="icon-lg"
            aria-label={gt`Filters`}
          />
        }
      >
        <ListFilterIcon />
      </PopoverTrigger>
      <PopoverPopup align="end" aria-label={gt`Filters`}>
        <div className="grid w-[26rem] max-w-[calc(100vw-2rem)] grid-cols-2 gap-6">
          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">
              <T>Show</T>
            </div>
            {option(gt`Given to a bot`, filter.given, (given) =>
              props.onChange({ ...filter, given }),
            )}
            {option(gt`Given to no bot`, filter.unused, (unused) =>
              props.onChange({ ...filter, unused }),
            )}
            <div className="mt-3 mb-1 text-xs font-medium text-muted-foreground">
              <T>Source</T>
            </div>
            {props.sources.map((source) =>
              option(sourceLabels[source], filter.sources.includes(source), (checked) =>
                props.onChange({
                  ...filter,
                  sources: checked
                    ? [...filter.sources, source]
                    : filter.sources.filter((other) => other !== source),
                }),
              ),
            )}
          </div>
          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">
              <T>What a bot has</T>
            </div>
            <div className="flex max-h-72 flex-col overflow-y-auto">
              {props.bots.map((bot) => (
                <button
                  key={bot.id}
                  type="button"
                  aria-pressed={filter.botId === bot.id}
                  onClick={() =>
                    props.onChange({ ...filter, botId: filter.botId === bot.id ? null : bot.id })
                  }
                  className="flex items-center gap-2.5 rounded-lg px-1 py-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-accent aria-pressed:font-medium"
                >
                  <StillBotAvatar environmentId={props.environmentId} bot={bot} size={20} />
                  <span className="truncate">{bot.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function AtelierPage(props: { readonly search: AtelierSearch }) {
  const gt = useGT();
  const navigate = useNavigate();
  const categoryLabels = useCategoryLabels();
  const environmentId = usePrimaryEnvironmentId();
  const library = useSkillLibrary(environmentId);
  const { bots } = useBotsOf(environmentId);
  const [filter, setFilter] = useState<SkillFilter>(NO_FILTER);
  const query = props.search.q ?? "";
  const view = props.search.view;

  const botsById = new Map(bots.map((bot) => [bot.id, bot]));
  const all = library.data ?? [];
  const skills = filterSkills(all, filter, query);
  const sources = SOURCES.filter((source) =>
    all.some((skill) => skill.versions.some((version) => version.origin === source)),
  );
  const setSearch = (next: AtelierSearch) =>
    void navigate({ to: "/atelier", search: next, replace: true });
  const open = (next: AtelierView) => void navigate({ to: "/atelier", search: { view: next } });
  const rows = (list: ReadonlyArray<SkillLibraryEntry>) =>
    list.map((skill) => (
      <SkillRow key={skill.name} skill={skill} environmentId={environmentId} bots={botsById} />
    ));

  const used = mostUsed(skills);
  const unused = givenToNone(skills);
  const viewTitle =
    view === "used"
      ? gt`Most used`
      : view === "unused"
        ? gt`Given to no bot`
        : view === undefined
          ? undefined
          : categoryLabels[view];
  const viewSkills =
    view === "used"
      ? used
      : view === "unused"
        ? unused
        : view === undefined
          ? []
          : sortedByName(skills.filter((skill) => skill.category === view));

  let body: ReactNode;
  if (library.error !== null && library.data === null) {
    body = <p className="px-2 text-sm text-destructive-foreground">{library.error}</p>;
  } else if (library.data === null) {
    body = null;
  } else if (skills.length === 0) {
    body = (
      <p className="px-2 text-sm text-muted-foreground">
        {all.length === 0 ? <T>No skill on this machine yet.</T> : <T>No skill matches.</T>}
      </p>
    );
  } else if (query.trim() !== "") {
    body = (
      <CatalogSection title={<T>Results</T>} count={skills.length}>
        <CatalogColumns>{rows(sortedByName(skills))}</CatalogColumns>
      </CatalogSection>
    );
  } else if (viewTitle !== undefined) {
    body = (
      <CatalogSection title={viewTitle} count={viewSkills.length}>
        <CatalogColumns>{rows(viewSkills)}</CatalogColumns>
      </CatalogSection>
    );
  } else {
    body = (
      <>
        {used.length > 0 ? (
          <CatalogSection
            title={<T>Most used</T>}
            count={used.length}
            {...(used.length > HOME_USED ? { onShowAll: () => open("used") } : {})}
          >
            <CatalogColumns>{rows(used.slice(0, HOME_USED))}</CatalogColumns>
          </CatalogSection>
        ) : null}
        {unused.length > 0 ? (
          <CatalogSection
            title={<T>Given to no bot</T>}
            count={unused.length}
            {...(unused.length > HOME_UNUSED ? { onShowAll: () => open("unused") } : {})}
          >
            <CatalogColumns>{rows(unused.slice(0, HOME_UNUSED))}</CatalogColumns>
          </CatalogSection>
        ) : null}
        <CatalogCategories
          title={<T>Categories</T>}
          categories={SKILL_CATEGORIES.filter((id) =>
            skills.some((skill) => skill.category === id),
          ).map((id) => ({ id, label: categoryLabels[id], icon: CATEGORY_ICONS[id] }))}
          onOpen={open}
        />
      </>
    );
  }

  const atelier = (
    <span className="inline-flex items-center gap-1.5">
      <ShapesIcon aria-hidden className="size-4" />
      <T>Atelier</T>
    </span>
  );
  return (
    <CatalogPage
      area="atelier"
      breadcrumbLabel={gt`Atelier breadcrumb`}
      breadcrumb={
        viewTitle === undefined ? (
          <WorkspaceBreadcrumbItem current>
            <WorkspaceBreadcrumbText>{atelier}</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbItem>
        ) : (
          <>
            <WorkspaceBreadcrumbItem>
              <Link
                to="/atelier"
                className="rounded-md outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <WorkspaceBreadcrumbText>{atelier}</WorkspaceBreadcrumbText>
              </Link>
            </WorkspaceBreadcrumbItem>
            <li aria-hidden className="text-icon-muted">
              /
            </li>
            <WorkspaceBreadcrumbItem current>
              <WorkspaceBreadcrumbText>{viewTitle}</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbItem>
          </>
        )
      }
    >
      <CatalogHeader
        title={<T>Atelier</T>}
        description={<T>Give your skills to your bots.</T>}
        search={query}
        onSearchChange={(q) => setSearch({ ...(view === undefined ? {} : { view }), q })}
        searchPlaceholder={gt`Search a skill`}
        controls={
          <SkillFilterMenu
            filter={filter}
            onChange={setFilter}
            sources={sources}
            bots={bots}
            environmentId={environmentId}
          />
        }
      />
      {body}
    </CatalogPage>
  );
}

export const isAtelierView = (value: unknown): value is AtelierView =>
  value === "used" || value === "unused" || SKILL_CATEGORIES.some((id) => id === value);
