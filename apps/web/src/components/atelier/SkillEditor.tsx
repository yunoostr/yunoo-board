import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { completeBotLayout } from "@yunoo/client-runtime/state/bots";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Bot,
  type BotId,
  BotSkillName,
  type EnvironmentId,
  type SkillFile,
} from "@yunoo/contracts";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import * as Schema from "effect/Schema";
import { CodeIcon, EyeIcon, FileTextIcon, FolderIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { cn } from "~/lib/utils";
import { botEnvironment, useBotLayouts, useBotsOf, useSkillLibrary } from "~/state/bots";
import { useAtomCommand } from "~/state/use-atom-command";
import { StillBotAvatar } from "../bots/BotAvatar";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { InputGroup, InputGroupInput } from "../ui/input-group";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

const SKILL_FILE = "SKILL.md";
const isSkillName = Schema.is(BotSkillName);
const EMPTY_LAYOUT = { ungrouped: [], groups: [] };

/** What the editor opens on: a new skill (written or imported), or one on disk. */
export interface SkillDraft {
  readonly name: string;
  readonly description: string;
  readonly files: ReadonlyArray<SkillFile>;
  readonly edit?: { readonly path: string; readonly token: string };
  /** Written for this bot only: saved in its folder, with no question about who gets it. */
  readonly forBot?: { readonly id: BotId; readonly name: string };
  /** Read from a folder: the editor says it imports. */
  readonly imported?: boolean;
}

const sameDraft = (left: SkillDraft, right: SkillDraft) =>
  left.name === right.name &&
  left.description === right.description &&
  left.files.length === right.files.length &&
  left.files.every(
    (file, index) =>
      file.path === right.files[index]?.path && file.content === right.files[index]?.content,
  );

const newFileName = (files: ReadonlyArray<SkillFile>) => {
  for (let index = 1; ; index++) {
    const name = index === 1 ? "notes.md" : `notes-${index}.md`;
    if (!files.some((file) => file.path.toLowerCase() === name)) return name;
  }
};

/** The file being written: numbered lines as code, or rendered. */
function FilePane(props: {
  readonly file: SkillFile;
  readonly preview: boolean;
  readonly onChange: (content: string) => void;
}) {
  const gt = useGT();
  if (props.file.base64 === true) {
    return (
      <p className="p-6 text-sm text-muted-foreground">
        <T>This file is not text. It is kept as it is.</T>
      </p>
    );
  }
  if (props.preview) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-8 pt-2 pb-8">
        <ChatMarkdown text={props.file.content} cwd={undefined} />
      </div>
    );
  }
  const lines = props.file.content.split("\n").length;
  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto pt-1 pb-6 font-mono text-xs leading-6">
      <div aria-hidden className="w-12 shrink-0 pe-4 text-end text-muted-foreground/60 select-none">
        {Array.from({ length: lines }, (_, index) => (
          <div key={index}>{index + 1}</div>
        ))}
      </div>
      <textarea
        aria-label={gt`Content of ${{ file: props.file.path }}`}
        value={props.file.content}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        spellCheck={false}
        wrap="off"
        className="min-w-0 flex-1 resize-none overflow-x-auto bg-transparent pe-6 outline-none [field-sizing:content]"
      />
    </div>
  );
}

function EditorStep(props: {
  readonly draft: SkillDraft;
  readonly onDraft: (draft: SkillDraft) => void;
  readonly takenNames: ReadonlyArray<string>;
  readonly onNext: () => void;
  readonly onCancel: () => void;
  readonly pending: boolean;
}) {
  const gt = useGT();
  const [selected, setSelected] = useState(SKILL_FILE);
  const [preview, setPreview] = useState(false);
  const { draft } = props;
  const editing = draft.edit !== undefined;
  const direct = editing || draft.forBot !== undefined;
  const file = draft.files.find((entry) => entry.path === selected) ?? draft.files[0];
  const nameProblem =
    draft.name === ""
      ? // A folder named without Latin letters gives no name: say what to type.
        draft.imported
        ? gt`Give it a name in lowercase Latin letters, digits and dashes, like weekly-changelog.`
        : null
      : !isSkillName(draft.name)
        ? gt`Use lowercase letters, digits and dashes.`
        : !editing && props.takenNames.includes(draft.name)
          ? gt`A skill already has this name.`
          : null;
  const setFile = (path: string, next: Partial<SkillFile>) =>
    props.onDraft({
      ...draft,
      files: draft.files.map((entry) => (entry.path === path ? { ...entry, ...next } : entry)),
    });
  const ready = isSkillName(draft.name) && nameProblem === null && draft.description.trim() !== "";
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {editing ? (
            draft.name
          ) : draft.imported ? (
            <T>Import a skill</T>
          ) : draft.forBot === undefined ? (
            <T>Write a skill</T>
          ) : (
            <T>
              Write a skill for <Var>{draft.forBot.name}</Var>
            </T>
          )}
        </DialogTitle>
      </DialogHeader>
      {/* Not a DialogPanel: its scroll area has no height for the files to fill. */}
      <div className="flex min-h-0 flex-1 flex-col px-6 pt-1 pb-1">
        <div className="flex min-h-0 flex-1 flex-col gap-5">
          <div className="flex flex-col items-stretch gap-3 lg:flex-row lg:items-start lg:gap-5">
            <label className="flex min-w-0 flex-col gap-2 lg:w-60">
              <span className="text-sm font-medium">
                <T>Name</T>
              </span>
              <InputGroup variant="filled" size="xl">
                <InputGroupInput
                  value={draft.name}
                  readOnly={editing}
                  aria-invalid={nameProblem !== null}
                  placeholder="weekly-changelog"
                  onChange={(event) => props.onDraft({ ...draft, name: event.currentTarget.value })}
                />
              </InputGroup>
              {nameProblem === null ? null : (
                <span role="alert" className="text-xs text-destructive-foreground">
                  {nameProblem}
                </span>
              )}
            </label>
            <label className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="text-sm font-medium">
                <T>What it does, and when to use it</T>
              </span>
              <InputGroup variant="filled">
                <Textarea
                  unstyled
                  value={draft.description}
                  rows={2}
                  onChange={(event) =>
                    props.onDraft({ ...draft, description: event.currentTarget.value })
                  }
                />
              </InputGroup>
            </label>
          </div>
          <div className="flex h-[28rem] overflow-hidden rounded-2xl border bg-background lg:h-auto lg:min-h-0 lg:flex-1">
            <div className="hidden w-56 shrink-0 flex-col border-e md:flex">
              <ul className="min-h-0 flex-1 overflow-y-auto p-2">
                <li className="flex items-center gap-2 px-2.5 py-2 text-sm text-muted-foreground">
                  <FolderIcon aria-hidden className="size-4 shrink-0" />
                  <span className="truncate">{draft.name || gt`new skill`}</span>
                </li>
                {draft.files.map((entry) => (
                  <li key={entry.path}>
                    <button
                      type="button"
                      aria-current={entry.path === file?.path ? "true" : undefined}
                      onClick={() => setSelected(entry.path)}
                      className="flex w-full items-center gap-2 rounded-lg py-2 ps-8 pe-2.5 text-start text-sm text-muted-foreground outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current]:bg-accent aria-[current]:font-medium aria-[current]:text-foreground"
                    >
                      <FileTextIcon aria-hidden className="size-4 shrink-0" />
                      <span className="truncate">{entry.path}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() => {
                  const path = newFileName(draft.files);
                  props.onDraft({ ...draft, files: [...draft.files, { path, content: "" }] });
                  setSelected(path);
                }}
                className="flex items-center gap-2 border-t px-4 py-3.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <PlusIcon aria-hidden className="size-4" />
                <T>Add a file</T>
              </button>
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              {file === undefined ? null : (
                <>
                  <div className="flex h-12 items-center gap-3 px-5 pt-2">
                    {file.path === SKILL_FILE ? (
                      <span className="flex-1 font-mono text-xs text-muted-foreground">
                        {file.path}
                      </span>
                    ) : (
                      <Input
                        size="sm"
                        aria-label={gt`File name`}
                        defaultValue={file.path}
                        key={file.path}
                        className="max-w-80 flex-1"
                        onBlur={(event) => {
                          const path = event.currentTarget.value.trim();
                          if (path === "" || path === file.path) return;
                          if (draft.files.some((entry) => entry.path === path)) return;
                          setFile(file.path, { path });
                          setSelected(path);
                        }}
                      />
                    )}
                    <span className="flex-1" />
                    <ToggleGroup
                      aria-label={gt`Show as`}
                      value={[preview ? "preview" : "code"]}
                      onValueChange={(values) => setPreview(values[0] === "preview")}
                    >
                      <Toggle value="preview" aria-label={gt`Preview`}>
                        <EyeIcon />
                      </Toggle>
                      <Toggle
                        value="code"
                        aria-label={gt({ context: "source text of a file" })`Code`}
                      >
                        <CodeIcon />
                      </Toggle>
                    </ToggleGroup>
                    {file.path === SKILL_FILE ? null : (
                      <Button
                        size="icon-sm"
                        variant="ghost-muted"
                        aria-label={gt`Delete ${{ file: file.path }}`}
                        onClick={() => {
                          props.onDraft({
                            ...draft,
                            files: draft.files.filter((entry) => entry.path !== file.path),
                          });
                          setSelected(SKILL_FILE);
                        }}
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </div>
                  <FilePane
                    file={file}
                    preview={preview}
                    onChange={(content) => setFile(file.path, { content })}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      <DialogFooter variant="bare" className="items-center">
        <span className="me-auto text-sm text-muted-foreground">
          <T>Your bots read the name and the sentence to know when to use it.</T>
        </span>
        <Button variant="ghost" onClick={props.onCancel}>
          <T>Cancel</T>
        </Button>
        <Button disabled={!ready || props.pending} onClick={props.onNext}>
          {direct ? <T>Save</T> : <T>Next</T>}
        </Button>
      </DialogFooter>
    </>
  );
}

function BotsStep(props: {
  readonly name: string;
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<Bot>;
  readonly chosen: ReadonlyArray<BotId>;
  readonly onChosen: (chosen: ReadonlyArray<BotId>) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
  readonly pending: boolean;
}) {
  const layout = completeBotLayout(
    props.bots,
    useBotLayouts().find((entry) => entry.environmentId === props.environmentId)?.layout ??
      EMPTY_LAYOUT,
  );
  const byId = new Map(props.bots.map((bot) => [bot.id, bot]));
  const sections = [
    { id: "", name: null, botIds: layout.ungrouped },
    ...layout.groups.map((group) => ({ id: group.id, name: group.name, botIds: group.botIds })),
  ].filter((section) => section.botIds.length > 0);
  const gt = useGT();
  const count = props.chosen.length;
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>
            Who gets <Var>{props.name}</Var>?
          </T>
        </DialogTitle>
        <DialogDescription>
          <T>You can change this from its page.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {sections.map((section) => (
          <div key={section.id} role="group" aria-label={section.name ?? undefined}>
            {section.name === null ? null : (
              <div className="pt-3 pb-1 text-xs font-medium text-muted-foreground">
                {section.name}
              </div>
            )}
            {section.botIds.flatMap((id) => {
              const bot = byId.get(id);
              if (bot === undefined) return [];
              return [
                <label key={id} className="flex cursor-pointer items-center gap-3 rounded-lg py-2">
                  <StillBotAvatar environmentId={props.environmentId} bot={bot} size={28} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{bot.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{bot.role}</span>
                  </span>
                  <Checkbox
                    checked={props.chosen.includes(id)}
                    onCheckedChange={(checked) =>
                      props.onChosen(
                        checked
                          ? [...props.chosen, id]
                          : props.chosen.filter((other) => other !== id),
                      )
                    }
                  />
                </label>,
              ];
            })}
          </div>
        ))}
      </DialogPanel>
      <DialogFooter variant="bare" className="items-center">
        <span className="me-auto text-sm text-muted-foreground">
          {gt`${plural({ count }, { one: part`${{ count }} bot chosen`, other: part`${{ count }} bots chosen` })}`}
        </span>
        <Button variant="ghost" onClick={props.onCancel}>
          <T>Cancel</T>
        </Button>
        <Button disabled={props.pending} onClick={props.onSave}>
          <T>Save</T>
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Writes a skill: the editor, then for a new skill who gets it, then one save. Nothing is written
 * before the last button, and closing with changes asks first.
 */
export function SkillEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly initial: SkillDraft;
  readonly onClose: () => void;
  readonly onSaved: (name: string) => void;
  /** After a save that stopped halfway: reads the skill again from disk. */
  readonly onReopen?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const library = useSkillLibrary(props.environmentId);
  const { bots } = useBotsOf(props.environmentId);
  const save = useAtomCommand(botEnvironment.saveSkill, { reportFailure: false });
  const [draft, setDraft] = useState(props.initial);
  const [step, setStep] = useState<"edit" | "bots">("edit");
  const [chosen, setChosen] = useState<ReadonlyArray<BotId>>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{
    message: string;
    reason: string | null;
  } | null>(null);
  const takenNames = (library.data ?? []).map((entry) => entry.name);

  const close = async () => {
    if (!sameDraft(draft, props.initial) || chosen.length > 0) {
      const confirmed = await (requestConfirmDialog(
        gt`Close without saving?
Your changes will be lost.`,
      ) ?? Promise.resolve(true));
      if (!confirmed) return;
    }
    props.onClose();
  };

  const write = async (force: boolean) => {
    if (!isSkillName(draft.name)) return;
    setPending(true);
    const result = await save({
      environmentId: props.environmentId,
      input: {
        name: draft.name,
        description: draft.description.trim(),
        files: draft.files,
        target:
          draft.edit !== undefined
            ? {
                kind: "edit",
                path: draft.edit.path,
                token: force ? null : draft.edit.token,
                // Only what was taken out here goes: a file added on disk meanwhile stays.
                removed: props.initial.files
                  .map((file) => file.path)
                  .filter((file) => !draft.files.some((entry) => entry.path === file)),
              }
            : draft.forBot !== undefined
              ? { kind: "bot", botId: draft.forBot.id }
              : { kind: "new", botIds: chosen },
      },
    });
    setPending(false);
    if (result._tag === "Success") {
      library.refresh();
      props.onSaved(draft.name);
      return;
    }
    const failure = squashAtomCommandFailure(result);
    setError({
      message: thrownErrorMessage(failure, m) ?? gt`Could not save.`,
      reason:
        failure !== null && typeof failure === "object" && "reason" in failure
          ? String(failure.reason)
          : null,
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && void close()}>
      <DialogPopup
        className={cn(
          step === "edit" ? "sm:max-w-[1280px] lg:h-[calc(100dvh-4rem)]" : "sm:max-w-[560px]",
        )}
      >
        {step === "edit" ? (
          <EditorStep
            draft={draft}
            onDraft={setDraft}
            takenNames={takenNames}
            pending={pending}
            onCancel={() => void close()}
            onNext={() =>
              draft.edit === undefined && draft.forBot === undefined
                ? setStep("bots")
                : void write(false)
            }
          />
        ) : (
          <BotsStep
            name={draft.name}
            environmentId={props.environmentId}
            bots={bots}
            chosen={chosen}
            onChosen={setChosen}
            pending={pending}
            onCancel={() => void close()}
            onSave={() => void write(false)}
          />
        )}
        {error === null ? null : (
          <div
            role="alert"
            className="mx-6 mb-4 flex items-center gap-3 text-sm text-destructive-foreground"
          >
            <span className="min-w-0 flex-1">{error.message}</span>
            {error.reason === "changed" ? (
              <Button size="sm" variant="outline" onClick={() => void write(true)}>
                <T>Save over it</T>
              </Button>
            ) : error.reason === "partly-saved" && props.onReopen !== undefined ? (
              <Button size="sm" variant="outline" onClick={props.onReopen}>
                <T>Reopen the skill</T>
              </Button>
            ) : null}
          </div>
        )}
      </DialogPopup>
    </Dialog>
  );
}
