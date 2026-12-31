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
import { T, useGT, useMessages } from "gt-react";
import * as Schema from "effect/Schema";
import { AlertTriangleIcon, MoreHorizontalIcon } from "~/icons";
import { useState } from "react";

import { botEnvironment, useSkillContent, useSkillLibrary } from "~/state/bots";
import { useAtomCommand } from "~/state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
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
import { type SkillDraft, SkillEditor } from "./SkillEditor";
import { fileVersions, skillBody, withoutRemoteImages } from "./atelierSkills.logic";
import { useCategoryLabels, useSourceLabels } from "./skillPresentation";
import { SkillGithubUpdates } from "./SkillFromGithub";
import { SkillVersions } from "./SkillVersions";
import { useGiveSkill } from "./useGiveSkill";

const NEAR = 4;
const isSkillName = Schema.is(BotSkillName);

const folderOf = (file: string) =>
  file.slice(0, Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")));

export function SkillMenu(props: {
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
export function EditSkill(props: { readonly environmentId: EnvironmentId; readonly path: string }) {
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

/** One skill as its page shows it: the version read, the bots that have it, where it comes from. */
export function useSkillDetails(
  environmentId: EnvironmentId,
  skill: SkillLibraryEntry,
  bots: ReadonlyArray<Bot>,
) {
  const gt = useGT();
  const sourceLabels = useSourceLabels();
  const { give, giveAll, error: giveError } = useGiveSkill(environmentId);
  const [menuError, setMenuError] = useState<string | null>(null);
  const library = useSkillLibrary(environmentId).data ?? [];
  // The version the page reads and "Modify" changes: the first, or the one clicked.
  const [shownPath, setShownPath] = useState<string | null>(null);
  const first = skill.versions.find((version) => version.path === shownPath) ?? skill.versions[0];
  const content = useSkillContent(environmentId, first?.path ?? null);
  const botsById = new Map(bots.map((bot) => [bot.id, bot]));
  const main = skill.versions[0];
  const owner = main?.botId === undefined ? undefined : botsById.get(main.botId);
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
  return {
    addedAt,
    botsById,
    content,
    error,
    first,
    give,
    giveAll,
    has,
    near,
    owner,
    setMenuError,
    setShownPath,
    writtenFor,
  };
}

type SkillDetails = ReturnType<typeof useSkillDetails>;

/** What keeps the skill from working, its updates on GitHub and its versions, when there are any. */
export function SkillProblems(props: {
  readonly environmentId: EnvironmentId;
  readonly skill: SkillLibraryEntry;
  readonly details: SkillDetails;
}) {
  const gt = useGT();
  const { skill } = props;
  const { botsById, first, giveAll, has, setShownPath } = props.details;
  return (
    <>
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
          <div key={version.path} className="flex items-start gap-3 rounded-xl border px-4 py-3">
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
      {isSkillName(skill.name) ? (
        <SkillGithubUpdates environmentId={props.environmentId} name={skill.name} />
      ) : null}
      {fileVersions(skill.versions).length > 1 && isSkillName(skill.name) ? (
        <SkillVersions
          name={skill.name}
          versions={skill.versions}
          environmentId={props.environmentId}
          bots={botsById}
          shown={first?.path ?? ""}
          onShow={setShownPath}
        />
      ) : null}
    </>
  );
}

/** The text of a skill's SKILL.md. */
export function SkillText(props: {
  readonly version: SkillVersion;
  readonly content: SkillDetails["content"];
}) {
  const gt = useGT();
  const { content, version: first } = props;
  return content.data === null ? (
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
            ? withoutRemoteImages(skillBody(content.data.text))
            : skillBody(content.data.text)
        }
        cwd={folderOf(first.path)}
      />
      {content.data.truncated ? (
        <p className="mt-3 text-sm text-muted-foreground">
          <T>The rest of the file is too long to show here.</T>
        </p>
      ) : null}
    </>
  );
}
