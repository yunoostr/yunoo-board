import { useNavigate } from "@tanstack/react-router";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  BotSkillName,
  SKILL_CATEGORIES,
  type Bot,
  type EnvironmentId,
  type SkillLibraryEntry,
  type SkillVersion,
} from "@yunoo/contracts";
import { pickSkillVersion } from "@yunoo/shared/skillPlan";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import * as Schema from "effect/Schema";
import {
  AlertTriangleIcon,
  FileTextIcon,
  FolderIcon,
  LockIcon,
  MoreHorizontalIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import {
  botEnvironment,
  useBotLayouts,
  useBotsOf,
  useSkillContent,
  useSkillLibrary,
} from "~/state/bots";
import { useAtomCommand } from "~/state/use-atom-command";
import { StillBotAvatar } from "../bots/BotAvatar";
import { BotPicker } from "../catalog/BotPicker";
import { CatalogColumns, CatalogPage, CatalogSection } from "../catalog/Catalog";
import ChatMarkdown from "../ChatMarkdown";
import { ClaudeAI, OpenAI } from "../Icons";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { AtelierEnvironmentPicker, useAtelierEnvironment } from "./AtelierEnvironment";
import { AtelierBreadcrumb } from "./AtelierPage";
import { type SkillDraft, SkillEditor } from "./SkillEditor";
import {
  fileVersions,
  SkillIcon,
  SkillRow,
  useCategoryLabels,
  useSourceLabels,
} from "./skillPresentation";
import { useGiveSkill } from "./useGiveSkill";

const NEAR = 4;
const isSkillName = Schema.is(BotSkillName);
const EMPTY_LAYOUT = { ungrouped: [], groups: [] };

/** The SKILL.md without its header, which the page already shows as name and description. */
const body = (text: string) => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
const withoutRemoteImages = (text: string) =>
  text.replace(/!\[([^\]]*)\]\(\s*(https?:\/\/[^)\s]+)[^)]*\)/g, "[$1]($2)");
const folderOf = (file: string) =>
  file.slice(0, Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")));

function Fact(props: { readonly label: ReactNode; readonly children: ReactNode }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{props.label}</div>
      <div className="mt-1 text-sm leading-relaxed">{props.children}</div>
    </div>
  );
}

function SkillMenu(props: {
  readonly skill: SkillLibraryEntry;
  readonly environmentId: EnvironmentId;
  readonly owner: Bot | undefined;
  readonly onError: (message: string | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const categoryLabels = useCategoryLabels();
  const setCategory = useAtomCommand(botEnvironment.setSkillCategory, { reportFailure: false });
  const share = useAtomCommand(botEnvironment.shareSkill, { reportFailure: false });
  const report = <E,>(result: AtomCommandResult<void, E>) =>
    props.onError(
      result._tag === "Success"
        ? null
        : (thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not save.`),
    );
  const { owner } = props;
  const name = props.skill.name;
  return (
    <Menu>
      <MenuTrigger render={<Button size="icon" variant="ghost" aria-label={gt`More`} />}>
        <MoreHorizontalIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuSub>
          <MenuSubTrigger>{gt`Category`}</MenuSubTrigger>
          <MenuSubPopup>
            <MenuRadioGroup
              value={props.skill.category}
              onValueChange={async (value) => {
                const category = SKILL_CATEGORIES.find((id) => id === value);
                if (category === undefined) return;
                report(
                  await setCategory({
                    environmentId: props.environmentId,
                    input: { name, category },
                  }),
                );
              }}
            >
              {SKILL_CATEGORIES.map((id) => (
                <MenuRadioItem key={id} value={id}>
                  {categoryLabels[id]}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuSubPopup>
        </MenuSub>
        {owner !== undefined && isSkillName(name) ? (
          <MenuItem
            onClick={async () =>
              report(
                await share({ environmentId: props.environmentId, input: { id: owner.id, name } }),
              )
            }
          >
            {gt`Share with every bot`}
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

/** "Modify": reads the folder fresh, then opens it in the editor. */
function EditSkill(props: { readonly environmentId: EnvironmentId; readonly path: string }) {
  const gt = useGT();
  const m = useMessages();
  const read = useAtomCommand(botEnvironment.readSkillFiles, { reportFailure: false });
  const [draft, setDraft] = useState<SkillDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const open = async () => {
    setPending(true);
    setError(null);
    const result = await read({ environmentId: props.environmentId, input: { path: props.path } });
    setPending(false);
    if (result._tag !== "Success") {
      setError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not open.`);
      return;
    }
    const files = result.value;
    setDraft({
      name: files.name,
      description: files.description,
      files: files.files,
      edit: { path: props.path, token: files.token },
    });
  };
  return (
    <>
      <Button variant="outline" disabled={pending} onClick={() => void open()}>
        <T>Modify</T>
      </Button>
      {error === null ? null : (
        <span role="alert" className="text-sm text-destructive-foreground">
          {error}
        </span>
      )}
      {draft === null ? null : (
        <SkillEditor
          environmentId={props.environmentId}
          initial={draft}
          onClose={() => setDraft(null)}
          onSaved={() => setDraft(null)}
          onReopen={() => {
            setDraft(null);
            void open();
          }}
        />
      )}
    </>
  );
}

/** The project a project version sits in: `<project>/.claude/skills/<name>/SKILL.md`. */
const projectOf = (file: string) => file.split(/[\\/]/).at(-5) ?? file;

/** Each version of a name, and who gets it: the same rule a bot's thread follows. */
function Versions(props: {
  readonly versions: ReadonlyArray<SkillVersion>;
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyMap<string, Bot>;
}) {
  const gt = useGT();
  const sourceLabels = useSourceLabels();
  const { versions } = props;
  // Outside a project and a bot's own folder, which version each agent's bots get.
  const shared = versions.filter((version) => version.botId === undefined);
  const claude = pickSkillVersion(shared, { agent: "claude", botId: null, projectRoot: null });
  const codex = pickSkillVersion(shared, { agent: "codex", botId: null, projectRoot: null });
  // One row per file, however many places it is found at.
  const rows = fileVersions(versions);
  return (
    <section>
      <h2 className="mb-2 text-base font-semibold">
        {gt`${{ count: rows.length }} versions, each in its place`}
      </h2>
      <ul>
        {rows.map((version) => {
          const bot = version.botId === undefined ? undefined : props.bots.get(version.botId);
          const file = version.realPath ?? version.path;
          const forClaude = (claude?.realPath ?? claude?.path) === file;
          const forCodex = (codex?.realPath ?? codex?.path) === file;
          const name =
            version.origin === "project"
              ? projectOf(version.path)
              : version.botId !== undefined
                ? (bot?.name ?? sourceLabels.bot)
                : version.origin === "claude"
                  ? "Claude Code"
                  : (sourceLabels[version.origin as keyof typeof sourceLabels] ?? version.origin);
          const use =
            version.broken !== undefined
              ? gt`Cannot be read`
              : version.origin === "project"
                ? gt`For every bot, in this project`
                : version.botId !== undefined
                  ? gt`For ${{ name }} only`
                  : forClaude && forCodex
                    ? gt`For your bots on Claude and Codex`
                    : forClaude
                      ? gt`For your bots on Claude`
                      : forCodex
                        ? gt`For your bots on Codex`
                        : gt`Not used by your bots`;
          return (
            <li key={version.path} className="flex items-center gap-3 border-b py-3">
              <span className="flex size-[30px] shrink-0 items-center justify-center rounded-full border bg-card [&>svg]:size-4">
                {bot !== undefined ? (
                  <StillBotAvatar environmentId={props.environmentId} bot={bot} size={30} />
                ) : version.origin === "codex" ? (
                  <OpenAI aria-hidden />
                ) : version.origin === "claude" || version.origin === "plugin" ? (
                  <ClaudeAI aria-hidden />
                ) : (
                  <FolderIcon aria-hidden className="text-muted-foreground" />
                )}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
              <span className="shrink-0 text-end text-sm text-muted-foreground">{use}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function SkillBody(props: {
  readonly skill: SkillLibraryEntry;
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const categoryLabels = useCategoryLabels();
  const sourceLabels = useSourceLabels();
  const { give, giveAll, error: giveError } = useGiveSkill(props.environmentId);
  const [menuError, setMenuError] = useState<string | null>(null);
  const layout =
    useBotLayouts().find((entry) => entry.environmentId === props.environmentId)?.layout ??
    EMPTY_LAYOUT;
  const library = useSkillLibrary(props.environmentId).data ?? [];
  const { skill, bots } = props;
  const first = skill.versions[0];
  const content = useSkillContent(props.environmentId, first?.path ?? null);
  const botsById = new Map(bots.map((bot) => [bot.id, bot]));
  const owner = first?.botId === undefined ? undefined : botsById.get(first.botId);
  // The bots' own lists move first; the library follows them.
  const has = bots.filter((bot) => bot.skills.includes(skill.name) || bot.id === owner?.id);
  const near = library
    .filter((other) => other.category === skill.category && other.name !== skill.name)
    .slice(0, NEAR);
  const error = giveError ?? menuError;
  const writtenFor =
    owner !== undefined
      ? gt`${{ name: owner.name }} only`
      : first === undefined
        ? null
        : first.origin === "agents"
          ? gt`All your bots`
          : (sourceLabels[
              first.origin === "plugin" ? "claude" : (first.origin as keyof typeof sourceLabels)
            ] ?? first.origin);
  const addedAt = content.data?.addedAt;

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-5 border-b pb-8">
        <SkillIcon skill={skill} environmentId={props.environmentId} bots={botsById} large />
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl leading-tight font-semibold tracking-tight break-words">
            {skill.name}
          </h1>
          {skill.description === "" ? null : (
            <p className="mt-1 text-base text-muted-foreground">{skill.description}</p>
          )}
        </div>
        {first === undefined || first.origin === "plugin" ? null : (
          <EditSkill environmentId={props.environmentId} path={first.path} />
        )}
        <SkillMenu
          skill={skill}
          environmentId={props.environmentId}
          owner={owner}
          onError={setMenuError}
        />
      </div>
      {error === null ? null : (
        <p role="alert" className="pt-4 text-sm text-destructive-foreground">
          {error}
        </p>
      )}
      <div className="grid grid-cols-1 gap-10 pt-8 @4xl:grid-cols-[minmax(0,1fr)_220px] @4xl:gap-16">
        <div className="flex min-w-0 flex-col gap-11">
          {first === undefined ? (
            <div className="flex items-center gap-3 rounded-xl border px-4 py-3">
              <AlertTriangleIcon aria-hidden className="size-4 shrink-0 text-warning-foreground" />
              <span className="min-w-0 flex-1 text-sm">
                <T>This skill is no longer on this computer. Its bots still have it on.</T>
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void giveAll(
                    has.map((bot) => bot.id),
                    skill.name,
                    false,
                  )
                }
              >
                <T>Take it off its bots</T>
              </Button>
            </div>
          ) : null}
          {skill.versions
            .filter((version) => version.broken !== undefined)
            .map((version) => (
              <div
                key={version.path}
                className="flex items-start gap-3 rounded-xl border px-4 py-3"
              >
                <AlertTriangleIcon
                  aria-hidden
                  className="mt-0.5 size-4 shrink-0 text-warning-foreground"
                />
                <span className="min-w-0 flex-1 text-sm">
                  {version.broken === "unreadable"
                    ? gt`This SKILL.md cannot be read.`
                    : version.broken === "too-large"
                      ? gt`The header of this SKILL.md is too long to read.`
                      : gt`The header of this SKILL.md does not parse.`}
                  <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">
                    {version.path}
                  </span>
                </span>
              </div>
            ))}
          {fileVersions(skill.versions).length > 1 ? (
            <Versions
              versions={skill.versions}
              environmentId={props.environmentId}
              bots={botsById}
            />
          ) : null}
          <section>
            <h2 className="mb-2 text-base font-semibold">
              <T>My bots</T>
            </h2>
            {has.length === 0 ? (
              <p className="border-b pt-1 pb-3 text-base text-muted-foreground">
                <T>
                  No bot has <Var>{skill.name}</Var> yet.
                </T>
              </p>
            ) : (
              <ul>
                {has.map((bot) => (
                  <li key={bot.id} className="flex items-center gap-3 border-b py-2.5">
                    <StillBotAvatar environmentId={props.environmentId} bot={bot} size={30} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{bot.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {bot.role}
                      </span>
                    </span>
                    {owner?.id === bot.id ? (
                      <LockIcon
                        aria-label={gt`Written for ${{ name: bot.name }}`}
                        className="me-2 size-4 text-muted-foreground"
                      />
                    ) : (
                      <Button
                        size="icon-sm"
                        variant="ghost-muted"
                        aria-label={gt`Take it off ${{ name: bot.name }}`}
                        onClick={() => void give(bot.id, skill.name, false)}
                      >
                        <XIcon />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {first === undefined || owner !== undefined ? null : (
              <BotPicker
                label={has.length === 0 ? gt`Give to a bot` : gt`Give to another bot`}
                environmentId={props.environmentId}
                bots={bots}
                layout={layout}
                has={has.map((bot) => bot.id)}
                onPick={(bot) => void give(bot.id, skill.name, true)}
              />
            )}
          </section>
          {first === undefined ? null : (
            <section>
              <h2 className="mb-2 text-base font-semibold">
                <T>What it tells your bots</T>
              </h2>
              <div className="mt-3 rounded-2xl border bg-card/50 px-7 py-6">
                {content.data === null ? (
                  <p className="text-sm text-muted-foreground">{content.error ?? gt`Loading…`}</p>
                ) : first.broken !== undefined && content.data.text === "" ? (
                  <p className="text-sm text-muted-foreground">
                    <T>This SKILL.md cannot be read.</T>
                  </p>
                ) : (
                  <>
                    <ChatMarkdown
                      text={
                        // A project's or a plugin's skill is someone else's text: its pictures
                        // from the web are links, not fetched when the page opens.
                        first.origin === "project" || first.origin === "plugin"
                          ? withoutRemoteImages(body(content.data.text))
                          : body(content.data.text)
                      }
                      cwd={folderOf(first.path)}
                    />
                    {content.data.truncated ? (
                      <p className="mt-3 text-sm text-muted-foreground">
                        <T>The rest of the file is too long to show here.</T>
                      </p>
                    ) : null}
                  </>
                )}
              </div>
            </section>
          )}
        </div>
        <aside className="grid grid-cols-2 gap-6 border-t pt-8 @4xl:flex @4xl:flex-col @4xl:border-t-0 @4xl:pt-1">
          {writtenFor === null ? null : <Fact label={<T>Written for</T>}>{writtenFor}</Fact>}
          {content.data === null || content.data.files.length === 0 ? null : (
            <Fact label={<T>Files</T>}>
              <ul className="flex flex-col gap-1">
                {content.data.files.map((file) => (
                  <li key={file} className="flex min-w-0 items-center gap-2">
                    <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{file}</span>
                  </li>
                ))}
              </ul>
            </Fact>
          )}
          <Fact label={<T>Category</T>}>
            {categoryLabels[skill.category as keyof typeof categoryLabels] ?? skill.category}
          </Fact>
          {addedAt === undefined || addedAt === null ? null : (
            <Fact label={<T>Added on</T>}>
              {new Date(addedAt).toLocaleDateString(locale, { dateStyle: "long" })}
            </Fact>
          )}
        </aside>
      </div>
      {near.length === 0 ? null : (
        <div className="mt-16 border-t pt-10">
          <CatalogSection title={<T>Related skills</T>}>
            <CatalogColumns>
              {near.map((other) => (
                <SkillRow
                  key={other.name}
                  skill={other}
                  environmentId={props.environmentId}
                  bots={botsById}
                  trailing={false}
                />
              ))}
            </CatalogColumns>
          </CatalogSection>
        </div>
      )}
    </div>
  );
}

export function SkillPage(props: { readonly name: string; readonly env: string | undefined }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, connected } = useAtelierEnvironment(props.env);
  const library = useSkillLibrary(environmentId);
  const { bots } = useBotsOf(environmentId);
  const skill = library.data?.find((entry) => entry.name === props.name);
  return (
    <CatalogPage
      area="atelier"
      breadcrumbLabel={gt`Atelier breadcrumb`}
      breadcrumb={
        <AtelierBreadcrumb
          current={props.name}
          search={environmentId === null ? {} : { env: environmentId }}
        />
      }
      headerEnd={
        <AtelierEnvironmentPicker
          environmentId={environmentId}
          connected={connected}
          onChange={(env) =>
            void navigate({
              to: "/atelier/skills/$name",
              params: { name: props.name },
              search: { env },
              replace: true,
            })
          }
        />
      }
    >
      {environmentId === null ? (
        <p className="text-sm text-muted-foreground">
          <T>No computer is connected.</T>
        </p>
      ) : library.data === null ? (
        library.error === null ? (
          <p className="text-sm text-muted-foreground">
            <T>Reading the skills…</T>
          </p>
        ) : (
          <p className="text-sm text-destructive-foreground">{library.error}</p>
        )
      ) : skill === undefined ? (
        <p className="text-sm text-muted-foreground">
          <T>
            No skill is named <Var>{props.name}</Var> on this computer.
          </T>
        </p>
      ) : (
        <SkillBody skill={skill} environmentId={environmentId} bots={bots} />
      )}
    </CatalogPage>
  );
}
