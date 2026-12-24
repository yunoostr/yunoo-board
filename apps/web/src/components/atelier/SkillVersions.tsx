import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Bot,
  type BotSkillName,
  BotSkillRejectedError,
  SkillSyncRecordsError,
  type EnvironmentId,
  type SkillDraft,
  type SkillDraftRef,
  type SkillSyncPlan,
  type SkillSyncResult,
  type SkillSyncRevertPlan,
  type SkillSyncState,
  type SkillVersion,
} from "@yunoo/contracts";
import { pickSkillVersion } from "@yunoo/shared/skillPlan";
import * as Schema from "effect/Schema";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { FolderIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import {
  botEnvironment,
  useSkillContent,
  useSkillDrafts,
  useSkillSyncBackups,
  useSkillSyncState,
} from "~/state/bots";
import { useAtomCommand } from "~/state/use-atom-command";
import { StillBotAvatar } from "../bots/BotAvatar";
import { ClaudeAI, OpenAI } from "../Icons";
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
import { Radio, RadioGroup } from "../ui/radio-group";
import { MergeProposal } from "./MergeProposal";
import { fileVersions, useSourceLabels } from "./skillPresentation";
import { SkillWithBot } from "./SkillWithBot";

/** One version as the page names it: whose it is, who gets it, its picture. */
type VersionRow = {
  readonly version: SkillVersion;
  readonly name: string;
  readonly use: string;
  readonly icon: ReactNode;
};

const isRejected = Schema.is(BotSkillRejectedError);
const isRecordsError = Schema.is(SkillSyncRecordsError);

/** A sync failure in the user's language; null when it has no message. */
function useSyncMessage() {
  const gt = useGT();
  const m = useMessages();
  return (failure: unknown) =>
    isRecordsError(failure)
      ? gt`Yunoo cannot read its list of backups for this skill. Nothing was changed. Its folder: ${{ folder: failure.folder }}`
      : thrownErrorMessage(failure, m);
}

/** What went wrong keeping a bot's version, said in the user's language. */
function useKeepProblem() {
  const gt = useGT();
  const syncMessage = useSyncMessage();
  return (failure: unknown, bot: string) => {
    if (isRejected(failure) && failure.reason === "draft-changed") {
      return gt`${{ name: bot }} changed its version since you read it. Read it again before keeping it.`;
    }
    if (isRejected(failure) && failure.reason === "draft-busy") {
      return gt`${{ name: bot }} is still answering. Keep its version once it is done.`;
    }
    if (isRejected(failure) && failure.reason === "draft-mismatch") {
      return gt`This proposal is not a version of this skill.`;
    }
    return syncMessage(failure) ?? gt`Could not read.`;
  };
}

const fileOf = (version: SkillVersion) => version.realPath ?? version.path;
const segments = (file: string) => file.split(/[\\/]/);
/** `<project>/.claude/skills/<name>/SKILL.md`: the project folder, with `depth` parents. */
const projectName = (file: string, depth: number) =>
  segments(file)
    .slice(-5 - depth, -4)
    .join("/");

/** One row per file, however many places it is found at, named the same way everywhere. */
function useVersionRows(
  versions: ReadonlyArray<SkillVersion>,
  environmentId: EnvironmentId,
  bots: ReadonlyMap<string, Bot>,
): ReadonlyArray<VersionRow> {
  const gt = useGT();
  const sourceLabels = useSourceLabels();
  // Outside a project and a bot's own folder, which version each agent's bots get.
  const shared = versions.filter((version) => version.botId === undefined);
  const claude = pickSkillVersion(shared, { agent: "claude", botId: null, projectRoot: null });
  const codex = pickSkillVersion(shared, { agent: "codex", botId: null, projectRoot: null });
  const rows = fileVersions(versions);
  const projects = rows.filter((version) => version.origin === "project");
  // Two projects in folders of the same name: the parent folders tell them apart.
  const depthOf = (file: string) => {
    let depth = 0;
    while (
      depth < segments(file).length - 5 &&
      projects.some(
        (other) =>
          other.path !== file && projectName(other.path, depth) === projectName(file, depth),
      )
    ) {
      depth += 1;
    }
    return depth;
  };
  return rows.map((version) => {
    const bot = version.botId === undefined ? undefined : bots.get(version.botId);
    const forClaude = claude !== undefined && fileOf(claude) === fileOf(version);
    const forCodex = codex !== undefined && fileOf(codex) === fileOf(version);
    const name =
      version.origin === "project"
        ? projectName(version.path, depthOf(version.path))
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
            ? projects.length > 0
              ? // A project's version wins in its threads, the bot's own included.
                gt`For ${{ name }} only; in ${{ projects: projects.map((project) => projectName(project.path, depthOf(project.path))).join(", ") }}, the project's`
              : gt`For ${{ name }} only`
            : forClaude && forCodex
              ? gt`For your bots on Claude and Codex`
              : forClaude
                ? gt`For your bots on Claude`
                : forCodex
                  ? gt`For your bots on Codex`
                  : gt`Not used by your bots`;
    const icon =
      bot !== undefined ? (
        <StillBotAvatar environmentId={environmentId} bot={bot} size={30} />
      ) : version.origin === "codex" ? (
        <OpenAI aria-hidden />
      ) : version.origin === "claude" || version.origin === "plugin" ? (
        <ClaudeAI aria-hidden />
      ) : (
        <FolderIcon aria-hidden className="text-muted-foreground" />
      );
    return { version, name, use, icon };
  });
}

function RowIcon(props: { readonly children: ReactNode }) {
  return (
    <span className="flex size-[30px] shrink-0 items-center justify-center rounded-full border bg-card [&>svg]:size-4">
      {props.children}
    </span>
  );
}

/** Enough of a path to tell it apart: from the project's folder, or the agent's folder on. */
const shortPath = (file: string, origin: string) => {
  const parts = segments(file);
  // A project's folder, or any whose origin is not known, keeps its parent folder.
  const kept = origin === "project" || origin === "" ? parts.slice(-5) : parts.slice(-4);
  return kept.length === parts.length ? file : `…/${kept.join("/")}`;
};
/** The SKILL.md without its header, as the page shows it. */
const withoutHeader = (text: string) => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();

const rowFor = (rows: ReadonlyArray<VersionRow>, path: string) =>
  rows.find((row) => row.version.path === path || fileOf(row.version) === path);

/** A SKILL.md shown whole in a column, with the folder's other files under it. */
function VersionText(props: { readonly environmentId: EnvironmentId; readonly path: string }) {
  const gt = useGT();
  const content = useSkillContent(props.environmentId, props.path);
  if (content.data === null) {
    return <p className="text-sm text-muted-foreground">{content.error ?? gt`Loading…`}</p>;
  }
  const others = content.data.files.filter((file) => file !== "SKILL.md");
  return (
    <>
      <pre className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
        {withoutHeader(content.data.text)}
      </pre>
      {others.length === 0 ? null : (
        <ul className="mt-4 border-t pt-3 font-mono text-xs text-muted-foreground">
          {others.map((file) => (
            <li key={file} className="truncate">
              {file}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The versions side by side; the one picked goes to the confirmation. */
function CompareVersions(props: {
  readonly name: string;
  readonly rows: ReadonlyArray<VersionRow>;
  readonly environmentId: EnvironmentId;
  readonly initial: string;
  /** The versions changed outside Yunoo since one was kept: keeping one keeps that change. */
  readonly changed: ReadonlyArray<string>;
  readonly onClose: () => void;
  /** Resolves to what went wrong, said in the window. */
  readonly onKeep: (row: VersionRow) => Promise<string | null>;
}) {
  const gt = useGT();
  const [picked, setPicked] = useState(props.initial);
  const [error, setError] = useState<string | null>(null);
  const row = rowFor(props.rows, picked);
  const others = props.rows.length - 1;
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-[min(1200px,calc(100vw-4rem))]">
        <DialogHeader>
          <DialogTitle>{gt`Keep one version of ${{ name: props.name }}`}</DialogTitle>
          <DialogDescription>
            {gt`The one you keep replaces the ${{ count: others }} others. Then a change is copied everywhere.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <RadioGroup
            value={picked}
            onValueChange={(value) => typeof value === "string" && setPicked(value)}
            aria-label={gt`Version to keep`}
          >
            <div className="grid auto-cols-fr grid-flow-col gap-4 overflow-x-auto">
              {props.rows.map((option) => (
                <label
                  key={option.version.path}
                  data-picked={option.version.path === picked || undefined}
                  className="flex min-h-[420px] min-w-[240px] cursor-pointer flex-col rounded-2xl border has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset data-picked:border-primary"
                >
                  <span className="flex items-center gap-3 border-b px-4 py-3">
                    <RowIcon>{option.icon}</RowIcon>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{option.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {props.changed.includes(option.version.path)
                          ? gt`Changed outside Yunoo`
                          : option.use}
                      </span>
                    </span>
                    <Radio value={option.version.path} />
                  </span>
                  <span className="block min-h-0 flex-1 overflow-y-auto px-4 py-3">
                    <VersionText environmentId={props.environmentId} path={option.version.path} />
                  </span>
                </label>
              ))}
            </div>
          </RadioGroup>
          {error !== null ? (
            <p role="alert" className="mt-3 text-sm text-destructive-foreground">
              {error}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={row === undefined}
            onClick={async () => row && setError(await props.onKeep(row))}
          >
            {row !== undefined && props.changed.includes(row.version.path)
              ? gt`Keep this change`
              : gt`Keep the one from ${{ name: row?.name ?? "" }}`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Names every folder that is about to be replaced; a file git tracks may be left aside. */
function ConfirmReplace(props: {
  readonly name: BotSkillName;
  readonly keep: VersionRow;
  /** What the server will replace, read when the version was picked. */
  readonly plan: SkillSyncPlan;
  /** A bot's draft that becomes the kept version. */
  readonly from?: SkillDraftRef | undefined;
  /** The bot whose proposal it is. */
  readonly by?: string | undefined;
  readonly rows: ReadonlyArray<VersionRow>;
  readonly environmentId: EnvironmentId;
  readonly onBack: () => void;
  /** Back to the bot's proposal, read again: it changed since it was read. */
  readonly onReadAgain: () => void;
  readonly onDone: (result: SkillSyncResult) => void;
}) {
  const gt = useGT();
  const keepProblem = useKeepProblem();
  const apply = useAtomCommand(botEnvironment.skillSyncApply, { reportFailure: false });
  const [skip, setSkip] = useState<ReadonlyArray<string>>([]);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [pending, setPending] = useState(false);
  const { environmentId, name, plan } = props;
  const keep = props.keep.version.path;
  const count = plan.copies.length - skip.length;
  const replace = async () => {
    setPending(true);
    const result = await apply({
      environmentId,
      input: {
        name,
        keep,
        skip,
        ...(props.from === undefined ? {} : { from: props.from }),
        ...(plan.draftPrint === undefined ? {} : { draftPrint: plan.draftPrint }),
      },
    });
    setPending(false);
    if (result._tag !== "Success") {
      const failure = squashAtomCommandFailure(result);
      setChanged(isRejected(failure) && failure.reason === "draft-changed");
      setError(keepProblem(failure, props.by ?? ""));
      return;
    }
    props.onDone(result.value);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onBack()}>
      <DialogPopup className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{gt`Replace ${{ count }} files?`}</DialogTitle>
          <DialogDescription>
            {props.by === undefined
              ? gt`The version from ${{ name: props.keep.name }} takes their place.`
              : gt`The version by ${{ name: props.by }} takes their place.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ul>
            {plan.copies.map((copy) => {
              const row = rowFor(props.rows, copy.path);
              const left = skip.includes(copy.path);
              return (
                <li
                  key={copy.path}
                  className="flex items-start gap-3 border-b py-3 last:border-b-0"
                >
                  <RowIcon>{row?.icon ?? <FolderIcon aria-hidden />}</RowIcon>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">
                      {gt`The version from ${{ name: row?.name ?? copy.origin }}`}
                    </span>
                    <span className="block font-mono text-xs break-all text-muted-foreground">
                      {shortPath(copy.path, copy.origin)}
                    </span>
                    {copy.gitTracked ? (
                      <label className="mt-2 flex items-center gap-2 text-xs text-warning-foreground">
                        <Checkbox
                          checked={!left}
                          onCheckedChange={(checked) =>
                            setSkip((now) =>
                              checked
                                ? now.filter((path) => path !== copy.path)
                                : [...now, copy.path],
                            )
                          }
                        />
                        <T>Git tracks this file in its project. Replace it anyway.</T>
                      </label>
                    ) : null}
                  </span>
                </li>
              );
            })}
            {plan.leftAside.map((copy) => (
              <li
                key={copy.path}
                className="border-b py-3 text-sm text-muted-foreground last:border-b-0"
              >
                {copy.reason === "unreadable"
                  ? gt`Left as it is: a file in this folder cannot be read. ${{ path: copy.path }}`
                  : copy.reason === "link"
                    ? gt`Left as it is: a link in this folder is never followed. ${{ path: copy.path }}`
                    : gt`Left as it is, Yunoo does not write there: ${{ path: copy.path }}`}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-muted-foreground">
            <T>Yunoo keeps a copy of the old files. You can go back from the skill's page.</T>
          </p>
          {error !== null ? (
            <p role="alert" className="mt-3 text-sm text-destructive-foreground">
              {error}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onBack}>
            <T>Back</T>
          </Button>
          {changed ? (
            <Button onClick={props.onReadAgain}>
              <T>Read it again</T>
            </Button>
          ) : null}
          <Button disabled={count === 0 || pending || changed} onClick={() => void replace()}>
            <T>Replace</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Says, before anything moves, which original each folder gets back, and from when. */
export function ConfirmRevert(props: {
  readonly plan: SkillSyncRevertPlan;
  readonly onBack: () => void;
  readonly onRevert: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  return (
    <Dialog open onOpenChange={(open) => !open && props.onBack()}>
      <DialogPopup className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>
            <T>Go back to the old versions?</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Each folder gets back what it held the first time Yunoo replaced it. What it holds now
              is backed up first.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ul>
            {props.plan.folders.map((folder) => (
              <li key={folder.path} className="border-b py-3 last:border-b-0">
                <span className="block font-mono text-xs break-all">
                  {shortPath(folder.path, "")}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {folder.problem === "missing-parent"
                    ? gt`Its folder no longer exists: it stays as it is.`
                    : folder.problem === "link"
                      ? gt`A folder on its way is now a link, and Yunoo writes through none: it stays as it is.`
                      : folder.problem === "no-backup"
                        ? gt`The backup of its original is missing: it stays as it is.`
                        : folder.originalAt === ""
                          ? gt`As it was before Yunoo replaced it.`
                          : gt`As it was on ${{ date: new Date(folder.originalAt).toLocaleString(locale, { dateStyle: "long", timeStyle: "short" }) }}.`}
                </span>
              </li>
            ))}
          </ul>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onBack}>
            <T>Back</T>
          </Button>
          <Button onClick={props.onRevert}>
            <T>Go back</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Past this, the page says how much room the backups take. */
const BACKUPS_LARGE = 10 * 1024 * 1024;
export const formatBytes = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const changedPaths = (sync: SkillSyncState) => [
  ...(sync.keptStatus === "synced" ? [] : [sync.kept]),
  ...sync.copies.filter((copy) => copy.status !== "synced").map((copy) => copy.path),
];

/**
 * The versions of a name: each in its place until one is kept, then the one kept everywhere,
 * or the one changed outside Yunoo with a way to put the kept one back.
 */
export function SkillVersions(props: {
  readonly name: BotSkillName;
  readonly versions: ReadonlyArray<SkillVersion>;
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyMap<string, Bot>;
  /** The version the page reads and "Modify" changes; a click on another shows it. */
  readonly shown: string;
  readonly onShow: (path: string) => void;
}) {
  const gt = useGT();
  const syncMessage = useSyncMessage();
  const locale = useLocale();
  const rows = useVersionRows(props.versions, props.environmentId, props.bots);
  const shownRow = rowFor(rows, props.shown);
  const shownText = useSkillContent(props.environmentId, props.shown).data?.text ?? "";
  const sync = useSkillSyncState(props.environmentId, props.name).data;
  const backups = useSkillSyncBackups(props.environmentId, props.name);
  const prune = useAtomCommand(botEnvironment.skillSyncPrune, { reportFailure: false });
  const restore = useAtomCommand(botEnvironment.skillSyncRestore, { reportFailure: false });
  const revert = useAtomCommand(botEnvironment.skillSyncRevert, { reportFailure: false });
  const [comparing, setComparing] = useState<string | null>(null);
  const [merging, setMerging] = useState<"ask" | SkillDraft | null>(null);
  const keepProblem = useKeepProblem();
  // Bumped to read the bot's proposal again from the start.
  const [reading, setReading] = useState(0);
  const [pruning, setPruning] = useState(false);
  // Why a bot's proposal is still open after keeping it.
  const [stays, setStays] = useState<string | null>(null);
  // A version a bot proposed and that is not kept yet.
  const proposed = (useSkillDrafts(props.environmentId).data ?? []).find(
    (draft) => draft.merge?.name === props.name,
  );
  const [keeping, setKeeping] = useState<{
    readonly from?: SkillDraft;
    readonly row: VersionRow;
    readonly plan: SkillSyncPlan;
  } | null>(null);
  const planOf = useAtomCommand(botEnvironment.skillSyncPlan, { reportFailure: false });
  const [error, setError] = useState<string | null>(null);
  // Files just replaced, said at the bottom of the page with a way back, as in the mockup.
  const [replaced, setReplaced] = useState<number | null>(null);
  const revertPlanOf = useAtomCommand(botEnvironment.skillSyncRevertPlan, { reportFailure: false });
  const [reverting, setReverting] = useState<SkillSyncRevertPlan | null>(null);
  /** "Go back" first says what it will put back. */
  const askRevert = async () => {
    setError(null);
    const result = await revertPlanOf({
      environmentId: props.environmentId,
      input: { name: props.name },
    });
    if (result._tag === "Success") setReverting(result.value);
    else setError(syncMessage(squashAtomCommandFailure(result)) ?? gt`Could not read.`);
  };
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer that takes the notice away after a while
  useEffect(() => {
    if (replaced === null) return;
    const timer = window.setTimeout(() => setReplaced(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [replaced]);
  const changed = sync === null ? [] : changedPaths(sync);
  const kept = sync === null ? undefined : rowFor(rows, sync.kept);
  const run = async (command: typeof restore) => {
    setError(null);
    const result = await command({
      environmentId: props.environmentId,
      input: { name: props.name },
    });
    if (result._tag !== "Success") {
      setError(syncMessage(squashAtomCommandFailure(result)) ?? gt`Could not save.`);
    } else if (result.value.failed.length > 0) {
      setError(
        gt`Could not write: ${{ paths: result.value.failed.map((copy) => copy.path).join(", ") }}`,
      );
    }
  };
  const statusOf = (row: VersionRow) => {
    const path = row.version.path;
    const status =
      sync === null
        ? "synced"
        : path === sync.kept
          ? sync.keptStatus
          : (sync.copies.find((copy) => copy.path === path)?.status ?? "synced");
    return status;
  };

  let body: ReactNode;
  if (sync === null || kept === undefined) {
    body = (
      <>
        <h2 className="mb-2 text-base font-semibold">
          {gt`${{ count: rows.length }} versions, each in its place`}
        </h2>
        <ul>
          {rows.map((row) => (
            <li key={row.version.path} className="border-b">
              <button
                type="button"
                aria-current={row.version.path === props.shown ? "true" : undefined}
                onClick={() => props.onShow(row.version.path)}
                className="-mx-3 flex w-[calc(100%+1.5rem)] items-center gap-3 rounded-lg px-3 py-3 text-start outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current]:bg-accent/60"
              >
                <RowIcon>{row.icon}</RowIcon>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{row.name}</span>
                <span className="shrink-0 text-end text-sm text-muted-foreground">{row.use}</span>
              </button>
            </li>
          ))}
        </ul>
        {shownRow === undefined ? null : (
          <p className="mt-3 text-sm text-muted-foreground">
            {gt`You are reading the version from ${{ name: shownRow.name }}. "Modify" changes this one.`}
          </p>
        )}
        {proposed === undefined ? null : (
          <p className="mt-3 flex items-center gap-3 text-sm">
            <span>
              {gt`${{ name: props.bots.get(proposed.botId)?.name ?? "" }} proposed a version.`}
            </span>
            <Button size="sm" variant="ghost" onClick={() => setMerging(proposed)}>
              <T>See it</T>
            </Button>
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setComparing(props.shown)}>
            <T>Keep one version</T>
          </Button>
          <Button variant="ghost" onClick={() => setMerging("ask")}>
            <T>Ask a bot to bring them together</T>
          </Button>
        </div>
      </>
    );
  } else if (changed.length === 0) {
    const copies = sync.copies.flatMap((copy) => rowFor(rows, copy.path)?.name ?? []);
    body = (
      <>
        <h2 className="mb-2 text-base font-semibold">
          <T>One version</T>
        </h2>
        <div className="flex items-center gap-3 border-b py-3">
          <RowIcon>{kept.icon}</RowIcon>
          <span className="min-w-0 flex-1 text-sm">
            <span className="font-medium">
              {sync.by === undefined
                ? gt`The one from ${{ name: kept.name }}`
                : gt`The version by ${{ name: props.bots.get(sync.by)?.name ?? kept.name }}`}
            </span>
            <span className="text-muted-foreground">
              {gt`, copied for ${{ names: new Intl.ListFormat(locale).format(copies) }}`}
            </span>
          </span>
          <span className="shrink-0 text-sm text-muted-foreground">
            <T>Up to date everywhere</T>
          </span>
        </div>
        <button
          type="button"
          className="mt-4 rounded-sm text-sm underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => void askRevert()}
        >
          {gt`Go back to the ${{ count: rows.length }} versions`}
        </button>
      </>
    );
  } else {
    const first = rowFor(rows, changed[0] ?? "");
    const changedAt =
      sync.kept === changed[0]
        ? sync.keptChangedAt
        : (sync.copies.find((copy) => copy.path === changed[0])?.changedAt ?? null);
    const date =
      changedAt === null
        ? null
        : new Date(changedAt).toLocaleDateString(locale, { day: "numeric", month: "long" });
    body = (
      <>
        <h2 className="mb-1 text-base font-semibold">
          <T>A version changed</T>
        </h2>
        <p className="mb-2 text-sm text-warning-foreground">
          {date === null
            ? gt`The version from ${{ name: first?.name ?? "" }} changed outside Yunoo. It is no longer the one you kept.`
            : gt`The version from ${{ name: first?.name ?? "" }} changed outside Yunoo on ${{ date }}. It is no longer the one you kept.`}
        </p>
        <ul>
          {rows.map((row) => {
            const status = statusOf(row);
            return (
              <li key={row.version.path} className="flex items-center gap-3 border-b py-3">
                <RowIcon>{row.icon}</RowIcon>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{row.name}</span>
                <span
                  className={
                    status === "synced"
                      ? "shrink-0 text-end text-sm text-muted-foreground"
                      : "shrink-0 text-end text-sm text-warning-foreground"
                  }
                >
                  {status === "modified"
                    ? gt`Changed`
                    : status === "missing"
                      ? gt`Missing`
                      : row.use}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="mt-4 flex gap-2">
          <Button onClick={() => void run(restore)}>
            <T>Put the kept version back</T>
          </Button>
          <Button variant="ghost" onClick={() => setComparing(changed[0] ?? null)}>
            <T>Compare</T>
          </Button>
        </div>
      </>
    );
  }

  return (
    <section>
      {body}
      {/* Said by itself: no keep, "Go back" or edit reaches the copies until the list reads. */}
      {(backups.data?.unreadable ?? null) === null ? null : (
        <p role="status" className="mt-3 text-sm text-warning-foreground">
          {gt`Yunoo cannot read its list of backups for this skill: it changes nothing here, and an edit is not copied to the other folders. Its folder: ${{ folder: backups.data?.unreadable ?? "" }}`}
        </p>
      )}
      {error === null ? null : (
        <p role="alert" className="mt-3 text-sm text-destructive-foreground">
          {error}
        </p>
      )}
      {/* Said once they take real room; clearing keeps every original. */}
      {(backups.data?.bytes ?? 0) < BACKUPS_LARGE || (backups.data?.oldBytes ?? 0) === 0 ? null : (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
          {gt`The backups of this skill take ${{ size: formatBytes(backups.data?.bytes ?? 0) }}.`}
          <Button size="sm" variant="ghost" onClick={() => setPruning(true)}>
            {gt`Clear the old ones (${{ size: formatBytes(backups.data?.oldBytes ?? 0) }})`}
          </Button>
        </p>
      )}
      {!pruning || backups.data === undefined || backups.data === null ? null : (
        <Dialog open onOpenChange={(open) => !open && setPruning(false)}>
          <DialogPopup className="sm:max-w-[560px]">
            <DialogHeader>
              <DialogTitle>
                <T>Clear the old backups?</T>
              </DialogTitle>
              <DialogDescription>
                {gt`This removes the old backups, ${{ size: formatBytes(backups.data.oldBytes) }} in all: the copies Yunoo made of each folder before replacing it, with any change made by hand there before. They cannot be brought back.`}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <p className="text-sm text-muted-foreground">
                <T>
                  Each folder's original stays, and so does the version every folder has: "Go back"
                  still works.
                </T>
              </p>
            </DialogPanel>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setPruning(false)}>
                <T>Back</T>
              </Button>
              <Button
                variant="destructive"
                onClick={async () => {
                  setPruning(false);
                  const result = await prune({
                    environmentId: props.environmentId,
                    input: { name: props.name },
                  });
                  if (result._tag !== "Success") {
                    setError(syncMessage(squashAtomCommandFailure(result)) ?? gt`Could not save.`);
                  }
                  backups.refresh();
                }}
              >
                <T>Clear them</T>
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
      {replaced === null ? null : (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-4 rounded-xl border bg-popover px-5 py-3 text-sm shadow-lg"
        >
          {gt`${{ count: replaced }} files replaced.`}
          <button
            type="button"
            className="rounded-sm underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={() => {
              setReplaced(null);
              void askRevert();
            }}
          >
            <T>Undo</T>
          </button>
        </div>
      )}
      {reverting === null ? null : (
        <ConfirmRevert
          plan={reverting}
          onBack={() => setReverting(null)}
          onRevert={() => {
            setReverting(null);
            void run(revert);
          }}
        />
      )}
      {comparing === null ? null : (
        <CompareVersions
          name={props.name}
          rows={rows}
          environmentId={props.environmentId}
          initial={comparing}
          changed={changed}
          onClose={() => setComparing(null)}
          onKeep={async (row) => {
            const result = await planOf({
              environmentId: props.environmentId,
              input: { name: props.name, keep: row.version.path },
            });
            if (result._tag !== "Success") {
              return syncMessage(squashAtomCommandFailure(result)) ?? gt`Could not read.`;
            }
            setComparing(null);
            setKeeping({ row, plan: result.value });
            return null;
          }}
        />
      )}
      {merging === "ask" ? (
        <SkillWithBot
          environmentId={props.environmentId}
          bots={[...props.bots.values()]}
          botId={null}
          merge={{ name: props.name, count: rows.length }}
          onClose={() => setMerging(null)}
          onStarted={setMerging}
        />
      ) : merging === null ? null : (
        <MergeProposal
          key={reading}
          notice={stays}
          environmentId={props.environmentId}
          draft={merging}
          bot={props.bots.get(merging.botId)}
          base={shownText}
          others={rows.length - 1}
          versionNames={new Map(rows.map((row) => [row.version.path, row.name]))}
          onClose={() => {
            setMerging(null);
            setStays(null);
          }}
          onKeep={async (draftToken) => {
            if (shownRow === undefined) return null;
            const result = await planOf({
              environmentId: props.environmentId,
              input: {
                name: props.name,
                keep: shownRow.version.path,
                from: { botId: merging.botId, id: merging.id },
                draftToken,
              },
            });
            if (result._tag !== "Success") {
              return keepProblem(
                squashAtomCommandFailure(result),
                props.bots.get(merging.botId)?.name ?? "",
              );
            }
            // The proposal goes where the version the page reads is.
            setKeeping({ row: shownRow, plan: result.value, from: merging });
            return null;
          }}
        />
      )}
      {keeping === null ? null : (
        <ConfirmReplace
          name={props.name}
          keep={keeping.row}
          plan={keeping.plan}
          from={
            keeping.from === undefined
              ? undefined
              : { botId: keeping.from.botId, id: keeping.from.id }
          }
          by={
            keeping.from === undefined
              ? undefined
              : (props.bots.get(keeping.from.botId)?.name ?? "")
          }
          rows={rows}
          environmentId={props.environmentId}
          onBack={() => {
            if (keeping.from === undefined) setComparing(keeping.row.version.path);
            setKeeping(null);
          }}
          onReadAgain={() => {
            setKeeping(null);
            setReading((count) => count + 1);
          }}
          onDone={(result) => {
            setKeeping(null);
            setReplaced(result.replaced.length);
            const paths = result.failed.map((copy) => copy.path).join(", ");
            // Every folder written, the server lets the proposal and its thread go; otherwise it
            // stays open, saying why.
            if (keeping.from !== undefined) {
              if (result.failed.length === 0) setMerging(null);
              else {
                setStays(
                  gt`The proposal stays until every folder has it. Could not write: ${{ paths }}`,
                );
              }
            } else if (result.failed.length > 0) {
              setError(gt`Could not write: ${{ paths }}`);
            }
          }}
        />
      )}
    </section>
  );
}
