import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { threadRuntimeIsActive } from "@yunoo/client-runtime/state/shell";
import { completeBotLayout } from "@yunoo/client-runtime/state/bots";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Bot,
  type BotId,
  BotSkillName,
  type EnvironmentId,
  type SkillDraft as BotSkillDraft,
  type SkillFile,
  BotSkillRejectedError,
  type SkillSaveResult,
  SkillDraftThreadError,
} from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, useLocale, useMessages, Var } from "gt-react";
import * as Schema from "effect/Schema";
import { CodeIcon, EyeIcon, FileTextIcon, FolderIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { cn, newMessageId } from "~/lib/utils";
import { botEnvironment, useBotLayouts, useBotsOf, useSkillLibrary } from "~/state/bots";
import { useProjects, useQuietThreadShell } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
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
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { formatBytes } from "./skillPresentation";
import { SimpleThread, SKILL_CHAT_FORM } from "./SimpleThread";

const isThreadError = Schema.is(SkillDraftThreadError);
const isRejected = Schema.is(BotSkillRejectedError);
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
  readonly readOnly: boolean;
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
        readOnly={props.readOnly}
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
  /** Written with a bot: the window's title, the chat beside the skill, and what else it shows. */
  readonly withBot?: {
    readonly title: ReactNode;
    readonly chat: ReactNode;
    /** While the bot writes: why the fields wait. */
    readonly locked: ReactNode | null;
    /** In place of the files, as a trial. */
    readonly pane: ReactNode | null;
    readonly actions: ReactNode;
  };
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
  const locked = props.withBot?.locked != null;
  // A bot's skill shows its fields once it has written something.
  const empty = props.withBot !== undefined && draft.files.length === 0;
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {props.withBot !== undefined ? (
            props.withBot.title
          ) : editing ? (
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
      <div className="flex min-h-0 flex-1 gap-6 px-6 pt-1 pb-1">
        {props.withBot === undefined ? null : (
          <div className="hidden w-96 shrink-0 flex-col md:flex">{props.withBot.chat}</div>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5">
          {empty ? null : (
            <div className="flex flex-col items-stretch gap-3 lg:flex-row lg:items-start lg:gap-5">
              <label className="flex min-w-0 flex-col gap-2 lg:w-60">
                <span className="text-sm font-medium">
                  <T>Name</T>
                </span>
                <InputGroup variant="filled" size="xl">
                  <InputGroupInput
                    value={draft.name}
                    readOnly={editing || locked}
                    aria-invalid={nameProblem !== null}
                    placeholder="weekly-changelog"
                    onChange={(event) =>
                      props.onDraft({ ...draft, name: event.currentTarget.value })
                    }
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
                    readOnly={locked}
                    rows={2}
                    onChange={(event) =>
                      props.onDraft({ ...draft, description: event.currentTarget.value })
                    }
                  />
                </InputGroup>
              </label>
            </div>
          )}
          {props.withBot?.pane != null ? (
            props.withBot.pane
          ) : (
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
                  disabled={locked || empty}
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
                {empty ? (
                  <p className="m-auto p-6 text-sm text-muted-foreground">
                    <T>The skill will be written here.</T>
                  </p>
                ) : null}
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
                      {file.path === SKILL_FILE || locked ? null : (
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
                      readOnly={locked}
                      onChange={(content) => setFile(file.path, { content })}
                    />
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      <DialogFooter variant="bare" className="items-center">
        <span role="status" className="me-auto text-sm text-muted-foreground">
          {props.withBot === undefined ? (
            <T>Your bots read the name and the sentence to know when to use it.</T>
          ) : (
            props.withBot.locked
          )}
        </span>
        <Button variant="ghost" onClick={props.onCancel}>
          <T>Cancel</T>
        </Button>
        {empty ? (
          // Before the bot writes, the window's button sends the line to it.
          <Button type="submit" form={SKILL_CHAT_FORM}>
            <T>Send</T>
          </Button>
        ) : (
          <>
            {props.withBot?.actions}
            <Button disabled={!ready || props.pending || locked} onClick={props.onNext}>
              {direct ? <T>Save</T> : <T>Next</T>}
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  );
}

export function BotsStep(props: {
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
 * A skill written with a bot: its chat beside the skill, the draft read again each time the bot's
 * turn ends, hand edits written back to the draft, and a trial in a project. While the bot works
 * the fields wait, as a read at the end of its turn would replace what was typed meanwhile.
 */
function useBotDraft(
  environmentId: EnvironmentId,
  withBot: { readonly draft: BotSkillDraft; readonly botName: string } | undefined,
  draft: SkillDraft,
  setDraft: (draft: SkillDraft) => void,
  bot: Bot | undefined,
) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const [session, setSession] = useState(withBot?.draft ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  // The bot wrote the draft after the hand edits began: the user chooses.
  const [conflict, setConflict] = useState(false);
  const read = useAtomCommand(botEnvironment.readSkillDraft, { reportFailure: false });
  const write = useAtomCommand(botEnvironment.writeSkillDraft, { reportFailure: false });
  const discard = useAtomCommand(botEnvironment.discardSkillDraft, { reportFailure: false });
  const tryDraft = useAtomCommand(botEnvironment.trySkillDraft, { reportFailure: false });
  const endTrial = useAtomCommand(botEnvironment.endSkillTrial, { reportFailure: false });
  const interrupt = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === environmentId &&
      project.isScratch !== true &&
      (project.archivedAt ?? null) === null,
  );
  const shell = useQuietThreadShell(
    session === null ? null : scopeThreadRef(environmentId, session.threadId),
  );
  const running = threadRuntimeIsActive(shell?.runtime);
  const pendingWrite = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Hand edits not yet in the draft folder; a failed write leaves them waiting.
  const dirty = useRef(false);
  // The draft as last edited or read, for writes that run after the render that made it.
  const latest = useRef(draft);
  // The folder as last read or written: a write names what changed since.
  const base = useRef<{ readonly token: string; readonly paths: ReadonlyArray<string> } | null>(
    null,
  );
  const ref = session === null ? null : { botId: session.botId, id: session.id };
  const failed = (result: Parameters<typeof squashAtomCommandFailure>[0]) =>
    setProblem(
      thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Something went wrong.`,
    );

  // Closing a draft stops its threads first; one that would not stop keeps the draft.
  // After a save, the skill is kept whatever happens to its threads: only stopping is retried.
  const stopFailed = (result: Parameters<typeof squashAtomCommandFailure>[0], saved: boolean) => {
    const failure = squashAtomCommandFailure(result);
    if (!isThreadError(failure)) return failed(result);
    const name = withBot?.botName ?? "";
    setProblem(
      saved
        ? gt`The skill is saved. The thread of ${{ name }} would not stop; save again to close it.`
        : gt`The thread of ${{ name }} would not stop. The draft is kept; try again in a moment.`,
    );
  };
  /** The draft did not read: what went wrong, which the bot can be asked to fix. */
  const [unreadable, setUnreadable] = useState<string | null>(null);
  /** Too large to read: the files taking the most room, which can be taken out. */
  const [largest, setLargest] = useState<
    ReadonlyArray<{ readonly path: string; readonly size: number }>
  >([]);
  const reload = async () => {
    if (ref === null) return;
    const result = await read({ environmentId, input: ref });
    if (result._tag !== "Success") {
      const failure = squashAtomCommandFailure(result);
      setLargest(isRejected(failure) ? (failure.largest ?? []) : []);
      setUnreadable(thrownErrorMessage(failure, m) ?? gt`Something went wrong.`);
      return;
    }
    setLargest([]);
    setUnreadable(null);
    const next = {
      ...latest.current,
      name: result.value.name,
      description: result.value.description,
      files: result.value.files,
    };
    latest.current = next;
    base.current = {
      token: result.value.token,
      paths: result.value.files.map((file) => file.path),
    };
    dirty.current = false;
    setConflict(false);
    setDraft(next);
  };
  /** Writes the hand edits waiting, if any; with `over`, over what the bot wrote meanwhile. */
  const flush = async (over = false): Promise<boolean> => {
    if (ref === null || base.current === null) return false;
    if (!dirty.current && !over) return true;
    if (pendingWrite.current !== null) clearTimeout(pendingWrite.current);
    pendingWrite.current = null;
    const next = latest.current;
    const paths = next.files.map((file) => file.path);
    const result = await write({
      environmentId,
      input: {
        ...ref,
        name: next.name,
        description: next.description.trim(),
        files: next.files,
        token: over ? null : base.current.token,
        removed: base.current.paths.filter((path) => !paths.includes(path)),
      },
    });
    if (result._tag === "Success") {
      base.current = { token: result.value.token, paths };
      dirty.current = false;
      setConflict(false);
      return true;
    }
    const failure = squashAtomCommandFailure(result);
    if (
      failure !== null &&
      typeof failure === "object" &&
      "reason" in failure &&
      failure.reason === "changed"
    ) {
      setConflict(true);
    } else failed(result);
    return false;
  };
  // Leaving the page or the tab sends what was typed in the last moment too.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- listens to the page being hidden or left, to send the waiting edits
  useEffect(() => {
    const send = () => void flush();
    const hidden = () => {
      if (document.visibilityState === "hidden") send();
    };
    window.addEventListener("pagehide", send);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", send);
      document.removeEventListener("visibilitychange", hidden);
    };
  });
  const wasRunning = useRef<boolean | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the bot writes the draft on disk: it is read again when the window opens and each time the bot's turn ends
  useEffect(() => {
    if (session === null || wasRunning.current === running) return;
    const first = wasRunning.current === null;
    wasRunning.current = running;
    if (first || !running) void reload();
  });
  if (session === null || withBot === undefined || ref === null) return null;

  const trialProject = projects.find((project) => project.id === session.trial?.projectId);
  const view = {
    title: (
      <T>
        Create a skill with <Var>{withBot.botName}</Var>
      </T>
    ),
    chat: (
      <SimpleThread
        environmentId={environmentId}
        threadRef={scopeThreadRef(environmentId, session.threadId)}
        bot={bot}
        reply
        // What was typed reaches the folder before the bot's turn reads it.
        beforeSend={() => flush()}
      />
    ),
    locked: running ? (
      <span className="flex items-center gap-3">
        <T>
          <Var>{withBot.botName}</Var> is writing. The fields free up when it is done.
        </T>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void interrupt({ environmentId, input: { threadId: session.threadId } })}
        >
          <T>Stop</T>
        </Button>
      </span>
    ) : unreadable !== null && largest.length > 0 ? (
      <span role="alert" className="flex flex-col gap-2 text-foreground">
        <T>The draft is too large to open. These files take the most room:</T>
        <ul className="flex flex-col gap-1">
          {largest.map((file) => (
            <li key={file.path} className="flex items-center gap-3">
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{file.path}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatBytes(file.size, locale)}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  // Nothing written, one file taken out: the same write as any hand edit.
                  const result = await write({
                    environmentId,
                    input: {
                      ...ref,
                      name: "",
                      description: "",
                      files: [],
                      token: null,
                      removed: [file.path],
                    },
                  });
                  if (result._tag === "Success") void reload();
                  else failed(result);
                }}
              >
                <T>Take it out</T>
              </Button>
            </li>
          ))}
        </ul>
      </span>
    ) : unreadable !== null ? (
      <span role="alert" className="flex items-center gap-3 text-foreground">
        <T>
          The draft does not read: <Var>{unreadable}</Var>
        </T>
        <Button
          size="sm"
          variant="outline"
          disabled={shell === null}
          onClick={async () => {
            if (shell === null) return;
            const result = await startTurn({
              environmentId,
              input: {
                threadId: session.threadId,
                message: {
                  messageId: newMessageId(),
                  role: "user",
                  // oxlint-disable-next-line yunoo/no-untranslated-copy -- model-facing, read by the bot as the user's message
                  text: `The skill draft in your folder does not read: ${unreadable} Fix its files so it reads again.`,
                  attachments: [],
                },
                modelSelection: shell.modelSelection,
                runtimeMode: shell.runtimeMode,
                interactionMode: shell.interactionMode,
                createdAt: new Date().toISOString(),
              },
            });
            if (result._tag === "Success") setUnreadable(null);
            else failed(result);
          }}
        >
          <T>
            Ask <Var>{withBot.botName}</Var> to fix it
          </T>
        </Button>
      </span>
    ) : conflict ? (
      <span role="alert" className="flex items-center gap-3 text-foreground">
        <T>
          <Var>{withBot.botName}</Var> changed the skill while you were editing it.
        </T>
        <Button size="sm" variant="outline" onClick={() => void flush(true)}>
          <T>Keep my changes</T>
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void reload()}>
          <T>Take its version</T>
        </Button>
      </span>
    ) : problem === null ? null : (
      <span role="alert" className="text-destructive-foreground">
        {problem}
      </span>
    ),
    pane:
      session.trial === undefined ? null : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-background">
          <div className="flex items-center gap-3 border-b px-5 py-3 text-sm">
            <span className="min-w-0 flex-1 truncate font-medium">
              {trialProject === undefined ? (
                <T>Trial</T>
              ) : (
                <T>
                  Trial in <Var>{trialProject.title}</Var>
                </T>
              )}
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                const result = await endTrial({ environmentId, input: ref });
                if (result._tag === "Success") setSession(result.value);
                else failed(result);
              }}
            >
              <T>Back to the skill</T>
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col px-8 pt-4 pb-6">
            <SimpleThread
              environmentId={environmentId}
              threadRef={scopeThreadRef(environmentId, session.trial.threadId)}
              bot={bot}
              reply={false}
            />
          </div>
        </div>
      ),
    actions:
      session.trial !== undefined || projects.length === 0 ? null : (
        <Menu>
          <MenuTrigger
            render={<Button variant="outline" disabled={running || draft.files.length === 0} />}
          >
            <T>Try it</T>
          </MenuTrigger>
          <MenuPopup align="end">
            {projects.map((project) => (
              <MenuItem
                key={project.id}
                onClick={async () => {
                  await flush();
                  const result = await tryDraft({
                    environmentId,
                    input: { ...ref, projectId: project.id },
                  });
                  if (result._tag === "Success") setSession(result.value);
                  else failed(result);
                }}
              >
                <T>
                  In <Var>{project.title}</Var>
                </T>
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ),
  };
  return {
    view,
    flush,
    /** Hand edits, written to the draft a moment after the last key. */
    edit: (next: SkillDraft) => {
      setDraft(next);
      latest.current = next;
      dirty.current = true;
      if (pendingWrite.current !== null) clearTimeout(pendingWrite.current);
      pendingWrite.current = setTimeout(() => void flush(), 600);
    },
    /** False when a thread of the draft would not stop: the draft stays, and the window says so. */
    discard: async () => {
      if (pendingWrite.current !== null) clearTimeout(pendingWrite.current);
      pendingWrite.current = null;
      const result = await discard({ environmentId, input: ref });
      if (result._tag === "Success") return true;
      stopFailed(result, true);
      return false;
    },
    /** Cancel asks whether to keep the draft; closing the window keeps it. */
    cancel: async (onClose: () => void) => {
      const thrown = await (requestConfirmDialog(
        gt`Throw this draft away?
Close the window instead to keep it and resume it from the Atelier.`,
      ) ?? Promise.resolve(false));
      if (!thrown) return;
      if (pendingWrite.current !== null) clearTimeout(pendingWrite.current);
      pendingWrite.current = null;
      const result = await discard({ environmentId, input: ref });
      if (result._tag === "Success") onClose();
      else stopFailed(result, false);
    },
  };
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
  /** Written with a bot, in a draft its thread writes. */
  readonly withBot?: { readonly draft: BotSkillDraft; readonly botName: string };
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
  const [saved, setSaved] = useState(false);
  const [waiting, setWaiting] = useState<SkillSaveResult["waiting"]>([]);
  const [error, setError] = useState<{
    message: string;
    reason: string | null;
  } | null>(null);
  const takenNames = (library.data ?? []).map((entry) => entry.name);
  const bot = useBotDraft(
    props.environmentId,
    props.withBot,
    draft,
    setDraft,
    bots.find((candidate) => candidate.id === props.withBot?.draft.botId),
  );

  const close = async () => {
    if (bot !== null) {
      // Closing keeps the draft, to resume from the Atelier; edits that did not save keep the
      // window open, where the problem shows.
      if (!(await bot.flush())) return;
      props.onClose();
      return;
    }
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
    // Saved already, its thread would not stop: only stopping is tried again.
    if (saved && bot !== null) {
      setPending(true);
      const stopped = await bot.discard();
      setPending(false);
      if (stopped) props.onSaved(draft.name);
      return;
    }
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
      // Saved: the draft and its threads go. A thread that would not stop keeps the window open.
      setSaved(true);
      if (bot !== null && !(await bot.discard())) return;
      // A bot waiting for a choice about its old settings did not get it yet.
      if (result.value.waiting.length > 0) {
        setWaiting(result.value.waiting);
        return;
      }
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
            onDraft={bot?.edit ?? setDraft}
            takenNames={takenNames}
            pending={pending}
            {...(bot === null ? {} : { withBot: bot.view })}
            onCancel={() => void (bot === null ? close() : bot.cancel(props.onClose))}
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
        {waiting.length === 0 ? null : (
          <div role="status" className="mx-6 mb-4 grid gap-2 text-sm text-warning">
            {waiting.map((entry) => (
              <span key={entry.id} className="flex flex-wrap items-center gap-x-2">
                {gt`${{ name: entry.name }} waits for your choice about their old settings.`}
                <Link
                  to="/settings/bots/$environmentId/$botId"
                  params={{ environmentId: props.environmentId, botId: entry.id }}
                  className="underline"
                >
                  <T>Open their settings</T>
                </Link>
              </span>
            ))}
            <div className="flex justify-end">
              <Button size="sm" onClick={() => props.onSaved(draft.name)}>
                <T>Close</T>
              </Button>
            </div>
          </div>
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
