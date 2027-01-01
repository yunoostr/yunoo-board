import { readPastedName, variableNameOf } from "@yunoo/client-runtime/state/bot-secrets";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  BOT_SECRET_DESCRIPTION_MAX_CHARS,
  type Bot,
  type BotId,
  type BotSecret,
  type BotSecretAccess,
  BotSecretChangedError,
  type BotSecretEffects,
  type BotSecretId,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Redacted from "effect/Redacted";
import { T, useGT } from "gt-react";
import {
  type ClipboardEvent,
  type ReactNode,
  type SyntheticEvent,
  useId,
  useRef,
  useState,
} from "react";

import { CheckIcon, Trash2Icon } from "~/icons";
import { cn } from "~/lib/utils";
import { botSecretsEnvironment } from "~/state/botSecrets";
import { useAtomCommand } from "~/state/use-atom-command";
import { StillBotAvatar } from "../bots/BotAvatar";
import { Segments } from "../new-design/Segments";
import { SecretInput } from "../settings/SecretInput";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { toastManager } from "../ui/toast";
import { DeleteSecretDialog, RemoveAccessDialog } from "./SecretConfirmDialogs";
import {
  accessGives,
  draftAccess,
  draftChanges,
  draftScope,
  EMPTY_SECRET_DRAFT,
  fieldValueOf,
  isPicked,
  type SecretDraft,
  typedValueOf,
} from "./secretDraft.logic";
import type { SecretTeam } from "./useSecretTeam";
import { type SecretProblem, useSecretProblem } from "./useSecretProblem";

// The server's limit for a variable name.
const NAME_MAX_CHARS = 128;

type Mode =
  /** With `bot`, a key for that one alone. */
  | { readonly kind: "add"; readonly bot: Bot | null }
  /** `linked`: from the form of another key, whose link had the focus. */
  | { readonly kind: "edit"; readonly secret: BotSecret; readonly linked: boolean };

interface SecretDialogOptions {
  readonly environmentId: EnvironmentId;
  /** Names the environment a new key goes to, when the page lists several. */
  readonly machine: string | null;
  readonly team: SecretTeam;
  /** Null while the keys are not known: the form keeps the one it opened on. */
  readonly secrets: ReadonlyArray<BotSecret> | null;
}

/** Adding, editing and deleting the keys of one environment. */
export function useSecretDialog(options: SecretDialogOptions) {
  const [session, setSession] = useState<{ readonly mode: Mode; readonly id: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const sessions = useRef(0);
  const open = (mode: Mode) => {
    setBusy(false);
    setSession({ mode, id: ++sessions.current });
  };
  const dialog = (
    <Dialog
      open={session !== null}
      onOpenChange={(next) => {
        // Closed while the server answers, nothing would tell how it went.
        if (!next && !busy) setSession(null);
      }}
    >
      <DialogPopup>
        {session === null ? null : (
          <SecretForm
            key={session.id}
            mode={session.mode}
            {...options}
            busy={busy}
            onBusyChange={setBusy}
            onEdit={(secret) => open({ kind: "edit", secret, linked: true })}
            onClose={() => setSession(null)}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
  return {
    add: (bot: Bot | null = null) => open({ kind: "add", bot }),
    edit: (secret: BotSecret) => open({ kind: "edit", secret, linked: false }),
    dialog,
  };
}

const changesSomething = (effects: BotSecretEffects) =>
  effects.added.length + effects.replaced.length + effects.removed.length > 0;

/** What the person has to agree to before the server does it. */
type Asking =
  | { readonly kind: "delete" }
  | {
      readonly kind: "remove";
      readonly bots: ReadonlyArray<BotId>;
      /** Those that keep the key under its new name. */
      readonly renamed: ReadonlyArray<BotId>;
    };

function SecretForm({
  mode,
  environmentId,
  machine,
  team,
  secrets,
  busy,
  onBusyChange,
  onEdit,
  onClose,
}: SecretDialogOptions & {
  readonly mode: Mode;
  readonly busy: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onEdit: (secret: BotSecret) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { bots } = team;
  const formId = useId();
  const problemOf = useSecretProblem();
  const create = useAtomCommand(botSecretsEnvironment.create, { reportFailure: false });
  const update = useAtomCommand(botSecretsEnvironment.update, { reportFailure: false });
  const remove = useAtomCommand(botSecretsEnvironment.remove, { reportFailure: false });
  const [draft, setDraft] = useState<SecretDraft>(EMPTY_SECRET_DRAFT);
  const [problem, setProblem] = useState<SecretProblem | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const botName = (id: BotId) => bots.find((bot) => bot.id === id)?.name ?? id;
  const problemFor = (error: Parameters<typeof problemOf>[0], deleting: boolean) =>
    problemOf(error, {
      value: typedValueOf(draft.value),
      botName,
      deleting,
    });

  // The key as the server last sent it. The form shows its changes as they come.
  const [secret, setSecret] = useState(mode.kind === "edit" ? mode.secret : null);
  const live = secret === null ? undefined : secrets?.find((entry) => entry.id === secret.id);
  if (secret !== null && live !== undefined && live !== secret && !busy) {
    setSecret(live);
    if (live.version !== secret.version && (asking !== null || draftChanges(draft, secret, bots))) {
      // What the person was agreeing to is no longer what would happen.
      setAsking(null);
      // The server may have said it already, as it refused to save or to delete the key.
      if (asking !== null || problem?.keyChanged !== true) {
        setProblem(problemFor(new BotSecretChangedError(), asking?.kind === "delete"));
      }
    }
  }
  const deleted = secret !== null && secrets !== null && live === undefined && !busy;
  const shown: SecretProblem | null = deleted
    ? { field: "form", text: gt`This key no longer exists.` }
    : problem;

  const fixedBot =
    mode.kind === "add" && mode.bot !== null
      ? (bots.find((bot) => bot.id === mode.bot?.id) ?? mode.bot)
      : null;
  const name = draft.name ?? secret?.name ?? "";
  const scope = draftScope(draft, secret);
  const access: BotSecretAccess | null =
    fixedBot === null
      ? draftAccess(draft, secret, bots)
      : { type: "some", bots: [{ id: fixedBot.id, since: fixedBot.createdAt }] };
  const canSubmit =
    !busy &&
    !deleted &&
    name.trim() !== "" &&
    access !== null &&
    (secret !== null || draft.value !== "") &&
    (problem === null || problem.canRetry === true);

  const change = (patch: Partial<SecretDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(null);
  };

  const fail = (
    result: Parameters<typeof squashAtomCommandFailure>[0],
    { deleting = false }: { readonly deleting?: boolean } = {},
  ) => {
    setAsking(null);
    setProblem(problemFor(squashAtomCommandFailure(result), deleting));
    onBusyChange(false);
  };

  const add = async (given: BotSecretAccess) => {
    onBusyChange(true);
    const result = await create({
      environmentId,
      input: {
        name: variableNameOf(name.trim()),
        description: (draft.description ?? "").trim(),
        value: Redacted.make(typedValueOf(draft.value)),
        access: given,
      },
    });
    if (result._tag === "Failure") return fail(result);
    onClose();
    toastManager.add({
      type: "success",
      title: changesSomething(result.value.effects)
        ? gt`Key added. It counts from each bot's next message.`
        : gt`Key added.`,
    });
  };

  const save = async (edited: BotSecret, confirmedRemoving: ReadonlyArray<BotId>) => {
    const changes = draftChanges(draft, edited, bots);
    if (changes === null) return onClose();
    onBusyChange(true);
    const result = await update({
      environmentId,
      input: { id: edited.id, version: edited.version, ...changes, confirmedRemoving },
    });
    if (result._tag === "Failure") return fail(result);
    if (result.value._tag === "confirm") {
      const given = changes.access ?? edited.access;
      setAsking({
        kind: "remove",
        bots: result.value.removing,
        renamed: result.value.removing.filter((id) => accessGives(given, id)),
      });
      onBusyChange(false);
      return;
    }
    onClose();
    toastManager.add({
      type: "success",
      title: changesSomething(result.value.effects)
        ? gt`Key saved. Changes count from each bot's next message.`
        : gt`Key saved.`,
    });
  };

  const removeSecret = async (edited: BotSecret) => {
    onBusyChange(true);
    const result = await remove({
      environmentId,
      input: { id: edited.id, version: edited.version },
    });
    if (result._tag === "Failure") return fail(result, { deleting: true });
    onClose();
  };

  const submit = () => {
    if (!canSubmit || access === null) return;
    void (secret === null ? add(access) : save(secret, []));
  };

  /** For a text pasted or dropped in the name, which shows what it holds: never a value. */
  const takeName = (event: SyntheticEvent, data: DataTransfer) => {
    const pasted = readPastedName(data.getData("text"));
    if (pasted.kind === "name") return;
    event.preventDefault();
    if (pasted.kind === "variable") {
      change({ name: pasted.name, value: fieldValueOf(pasted.value) });
    } else {
      setProblem({
        field: "name",
        canRetry: true,
        text: gt`Paste one key at a time, as NAME=value.`,
      });
    }
  };
  const pasteValue = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = fieldValueOf(event.clipboardData.getData("text"));
    // On a single line the browser does it better: it keeps the cursor and the undo.
    if (typedValueOf(pasted) === pasted) return;
    event.preventDefault();
    const { selectionStart, selectionEnd } = event.currentTarget;
    change({
      value:
        draft.value.slice(0, selectionStart ?? draft.value.length) +
        pasted +
        draft.value.slice(selectionEnd ?? draft.value.length),
    });
  };

  const taken = shown?.takenBy === undefined ? undefined : secretOf(secrets, shown.takenBy);
  const valueHint =
    secret === null
      ? null
      : secret.value === "kept"
        ? gt`A new value counts from each bot's next message.`
        : gt`No bot gets this key until you enter its value again.`;

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {secret !== null
            ? gt`Edit key`
            : fixedBot !== null
              ? gt`Add a key for ${{ bot: fixedBot.name }}`
              : gt`Add a key`}
        </DialogTitle>
        {secret !== null || machine === null ? null : (
          <DialogDescription>{gt`On ${{ machine }}`}</DialogDescription>
        )}
      </DialogHeader>
      <DialogPanel>
        <form
          id={formId}
          className="grid gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Field
            label={gt`Name`}
            problem={shown?.field === "name" ? shown.text : null}
            action={
              taken === undefined ? null : (
                <button
                  type="button"
                  className="cursor-pointer rounded-sm text-nd-text underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={() => onEdit(taken)}
                >
                  <T>Edit that key</T>
                </button>
              )
            }
          >
            {(field) => (
              <Input
                {...field}
                font="mono"
                value={name}
                maxLength={NAME_MAX_CHARS}
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                // The dialog gives the focus to its first field when it opens, not when it changes key.
                autoFocus={mode.kind === "edit" && mode.linked}
                onPaste={(event) => takeName(event, event.clipboardData)}
                onDrop={(event) => takeName(event, event.dataTransfer)}
                onChange={(event) => {
                  const input = event.currentTarget;
                  const { nativeEvent } = event;
                  if (nativeEvent instanceof InputEvent && nativeEvent.isComposing) {
                    change({ name: input.value });
                    return;
                  }
                  const written = variableNameOf(input.value);
                  if (written !== input.value) {
                    // Written here rather than by React, which would move the cursor to the end.
                    const caret = input.selectionStart;
                    input.value = written;
                    input.setSelectionRange(caret, caret);
                  }
                  change({ name: written });
                }}
                onBlur={() => {
                  const written = variableNameOf(name.trim());
                  if (draft.name !== undefined && written !== name) change({ name: written });
                }}
              />
            )}
          </Field>
          <Field
            label={gt`Value`}
            problem={shown?.field === "value" ? shown.text : null}
            hint={valueHint}
          >
            {(field) => (
              <SecretInput
                {...field}
                configured={secret?.value === "kept"}
                placeholder=""
                value={draft.value}
                onPaste={pasteValue}
                onChange={(event) => change({ value: event.currentTarget.value })}
              />
            )}
          </Field>
          <Field
            label={
              <span>
                <T>
                  What it is for <span className="font-normal text-nd-text-muted">(optional)</span>
                </T>
              </span>
            }
          >
            {(field) => (
              <Input
                {...field}
                value={draft.description ?? secret?.description ?? ""}
                maxLength={BOT_SECRET_DESCRIPTION_MAX_CHARS}
                autoComplete="off"
                placeholder={gt`For example: generate images`}
                onChange={(event) => change({ description: event.currentTarget.value })}
              />
            )}
          </Field>
          <div className="grid gap-1.5">
            <Label render={<span />}>
              <T>Who can use it</T>
            </Label>
            {fixedBot === null ? (
              <>
                <div className="flex">
                  <Segments
                    label={gt`Who can use it`}
                    value={scope}
                    options={[
                      { value: "all", label: gt`All bots` },
                      { value: "some", label: gt`Some bots` },
                    ]}
                    onValueChange={(next) => change({ scope: next })}
                  />
                </div>
                {scope === "some" ? (
                  <BotChoice
                    environmentId={environmentId}
                    team={team}
                    secret={secret}
                    draft={draft}
                    onPick={(id, picked) =>
                      change({ scope: "some", picked: new Map(draft.picked).set(id, picked) })
                    }
                  />
                ) : null}
              </>
            ) : (
              <span className="flex items-center gap-2 text-nd-text">
                <StillBotAvatar environmentId={environmentId} bot={fixedBot} size={20} />
                {gt`Only ${{ bot: fixedBot.name }}`}
              </span>
            )}
            {access === null ? null : (
              <p className="text-xs leading-4.5 text-nd-text-muted">
                {fixedBot !== null
                  ? gt`Yunoo gives the key to ${{ bot: fixedBot.name }}, who can read it.`
                  : access.type === "all"
                    ? gt`Yunoo gives the key to all your bots, now and later. They can read it.`
                    : access.type === "some"
                      ? gt`Yunoo gives the key to these bots, and they can read it.`
                      : gt`No bot gets the key. It stays in the vault.`}
              </p>
            )}
            {shown?.field === "access" ? <ProblemText>{shown.text}</ProblemText> : null}
          </div>
          {shown?.field === "form" ? <ProblemText>{shown.text}</ProblemText> : null}
        </form>
      </DialogPanel>
      <DialogFooter variant="bare">
        {secret === null || deleted ? null : (
          <Button
            variant="ghost-muted"
            className="sm:-ms-2.5 sm:me-auto"
            disabled={busy}
            onClick={() => setAsking({ kind: "delete" })}
          >
            <Trash2Icon aria-hidden />
            <T>Delete key</T>
          </Button>
        )}
        <DialogClose render={<Button variant="ghost" disabled={busy} />}>
          <T>Cancel</T>
        </DialogClose>
        <Button type="submit" form={formId} disabled={!canSubmit}>
          {secret === null ? <T>Add key</T> : <T>Save</T>}
        </Button>
      </DialogFooter>
      {secret === null ? null : (
        <>
          <DeleteSecretDialog
            open={asking?.kind === "delete"}
            name={secret.name}
            busy={busy}
            onCancel={() => setAsking(null)}
            onConfirm={() => void removeSecret(secret)}
          />
          <RemoveAccessDialog
            open={asking?.kind === "remove"}
            name={secret.name}
            losing={namesOf(asking, false).map(botName)}
            renamed={namesOf(asking, true).map(botName)}
            busy={busy}
            onCancel={() => setAsking(null)}
            onConfirm={() => {
              if (asking?.kind === "remove") void save(secret, asking.bots);
            }}
          />
        </>
      )}
    </>
  );
}

const secretOf = (secrets: ReadonlyArray<BotSecret> | null, id: BotSecretId) =>
  secrets?.find((entry) => entry.id === id);

const namesOf = (asking: Asking | null, renamed: boolean): ReadonlyArray<BotId> =>
  asking?.kind === "remove"
    ? asking.bots.filter((id) => asking.renamed.includes(id) === renamed)
    : [];

function ProblemText({ children }: { readonly children: string }) {
  return (
    <p role="alert" className="text-xs leading-4.5 text-nd-removed">
      {children}
    </p>
  );
}

function Field(props: {
  readonly label: ReactNode;
  readonly problem?: string | null;
  /** Beside the problem: what settles it. */
  readonly action?: ReactNode;
  readonly hint?: string | null;
  readonly children: (field: {
    readonly id: string;
    readonly "aria-invalid": boolean;
    readonly "aria-describedby": string | undefined;
  }) => ReactNode;
}) {
  const id = useId();
  const problem = props.problem ?? null;
  const hint = props.hint ?? null;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      {props.children({
        id,
        "aria-invalid": problem !== null,
        "aria-describedby": problem === null && hint === null ? undefined : `${id}-note`,
      })}
      {problem !== null ? (
        <div
          id={`${id}-note`}
          className="flex flex-wrap items-baseline gap-x-1.5 text-xs leading-4.5"
        >
          <ProblemText>{problem}</ProblemText>
          {props.action}
        </div>
      ) : hint !== null ? (
        <p id={`${id}-note`} className="text-xs leading-4.5 text-nd-text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** The environment's bots, those that get the key ticked. */
function BotChoice(props: {
  readonly environmentId: EnvironmentId;
  readonly team: SecretTeam;
  readonly secret: BotSecret | null;
  readonly draft: SecretDraft;
  readonly onPick: (id: BotId, picked: boolean) => void;
}) {
  const gt = useGT();
  const { secret, draft } = props;
  const { bots, known } = props.team;
  // Bots the server cannot read have the key and are not in its list: they can still lose it.
  const unlisted =
    known && secret?.access.type === "some"
      ? secret.access.bots.filter((holder) => !bots.some((bot) => bot.id === holder.id))
      : [];
  const choices = [
    ...bots.map((bot) => ({ id: bot.id, name: bot.name, bot })),
    ...unlisted.map(({ id }) => ({ id, name: String(id), bot: null })),
  ];
  if (choices.length === 0) return null;
  return (
    <div
      className={cn(
        "grid grid-rows-[1fr]",
        // Only when the person asks for it: a key opened on its bots shows them at once.
        draft.scope === undefined
          ? null
          : "transition-[grid-template-rows,opacity] duration-200 ease-out starting:grid-rows-[0fr] starting:opacity-0 motion-reduce:transition-opacity",
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div
          role="group"
          aria-label={gt`Some bots`}
          className="grid max-h-46.5 grid-cols-2 gap-1 overflow-y-auto overscroll-contain sm:grid-cols-3"
        >
          {choices.map(({ id, name, bot }) => {
            const picked = isPicked(draft, secret, id);
            return (
              <button
                key={id}
                type="button"
                role="checkbox"
                aria-checked={picked}
                onClick={() => props.onPick(id, !picked)}
                className={cn(
                  "flex h-8.5 min-w-0 cursor-pointer items-center gap-2 rounded-nd-row border px-2.25 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  picked
                    ? "border-nd-line-selected bg-nd-selected-in-panel text-nd-text"
                    : "border-transparent text-nd-text-muted hover:bg-nd-hover hover:text-nd-text",
                )}
              >
                {bot === null ? null : (
                  <StillBotAvatar environmentId={props.environmentId} bot={bot} size={20} />
                )}
                <span className="min-w-0 flex-1 truncate text-start">{name}</span>
                {picked ? <CheckIcon aria-hidden className="size-3.5 shrink-0" /> : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
