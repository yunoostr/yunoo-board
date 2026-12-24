import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Bot,
  type BotId,
  type BotSkillName,
  type EnvironmentId,
  SkillGithubError,
  type SkillGithubPreview,
} from "@yunoo/contracts";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import * as Schema from "effect/Schema";
import { ChevronDownIcon, FileTextIcon } from "lucide-react";
import { useId, useState } from "react";

import { botEnvironment, useSkillGithubUpdate } from "~/state/bots";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { InputGroup, InputGroupInput } from "../ui/input-group";
import { BotsStep } from "./SkillEditor";
import { formatBytes } from "./skillPresentation";

const isGithubError = Schema.is(SkillGithubError);
const isChangedHere = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
  const failure = squashAtomCommandFailure(result);
  return isGithubError(failure) && failure.reason === "changed-here";
};

/** What went wrong with GitHub, in the user's language, a retry time in local time. */
function useGithubProblem() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  return (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
    const failure = squashAtomCommandFailure(result);
    if (!isGithubError(failure)) {
      return thrownErrorMessage(failure, m) ?? gt`Something went wrong.`;
    }
    switch (failure.reason) {
      case "invalid-address":
        return gt`Paste the address of a GitHub repository, like owner/repo or its link.`;
      case "not-found":
        return gt`This repository is private or does not exist. Yunoo only reads public repositories.`;
      case "rate-limited":
        return failure.retryAt === undefined
          ? gt`GitHub limits reading without an account. Try again in an hour.`
          : gt`GitHub limits reading without an account. Try again after ${{ time: new Date(failure.retryAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) }}.`;
      case "too-large":
        return gt`This repository or skill is too large to read here.`;
      case "no-skill":
        return gt`There is no SKILL.md in this repository or folder.`;
      case "unsafe-path": {
        const file = failure.file ?? "";
        switch (failure.why) {
          case "link":
            return gt`${{ file }} is a link, which Yunoo never follows. Nothing was installed.`;
          case "hidden":
            return gt`${{ file }} is a hidden file, which a skill cannot hold. Nothing was installed.`;
          case "windows-name":
            return gt`${{ file }} has a name Windows refuses. Nothing was installed.`;
          case "normalized":
            return gt`${{ file }} has the same name as another file once its letters are written the same way. Nothing was installed.`;
          case "case":
            return gt`${{ file }} differs from another file only by its capitals, which is one file on macOS and Windows. Nothing was installed.`;
          case "encoding":
            return gt`The name of ${{ file }} is not readable text. Nothing was installed.`;
          default:
            return gt`${{ file }} leaves the skill folder. Nothing was installed.`;
        }
      }
      case "network":
        return gt`GitHub could not be reached. Check the connection and try again.`;
      case "expired":
        return gt`This reading is too old. Read the repository again.`;
      case "exists":
        return gt`A skill with this name is already in the library.`;
      case "changed-here":
        return gt`This skill changed here since you read the update. Nothing was replaced.`;
      case "renamed":
        return gt`The new version has another name. Nothing was replaced.`;
      case "no-backup":
        return gt`The copy of the version before is gone. Nothing was changed.`;
      case "header-too-large":
        return gt`This SKILL.md's header is too long to read. Nothing was installed.`;
    }
  };
}

/** How many files left out are named; the rest are counted. */
const SKIPPED_SHOWN = 3;

/** A long text is read a part at a time, every part reachable. */
const PART = 20_000;

/** One file's text, a part at a time. */
function FileText(props: { readonly text: string }) {
  const [parts, setParts] = useState(1);
  const total = Math.max(1, Math.ceil(props.text.length / PART));
  return (
    <div className="mb-3 flex flex-col gap-2">
      <pre className="max-h-80 overflow-auto rounded-xl border bg-background p-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
        {props.text.slice(0, parts * PART)}
      </pre>
      {parts >= total ? null : (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          onClick={() => setParts((shown) => shown + 1)}
        >
          <T>
            Read on (<Var>{parts + 1}</Var> of <Var>{total}</Var>)
          </T>
        </Button>
      )}
    </div>
  );
}

/**
 * A skill's files as read from GitHub: each one readable, or said that it cannot be, and what a
 * bot could do with it said in plain words. Nothing here says a skill is safe.
 */
function GithubReview(props: { readonly preview: SkillGithubPreview }) {
  const gt = useGT();
  const locale = useLocale();
  const [open, setOpen] = useState<string | null>(null);
  const { preview } = props;
  const withSignal = (signal: SkillGithubPreview["files"][number]["signals"][number]) =>
    preview.files.filter((file) => file.signals.includes(signal)).map((file) => file.path);
  const grants = withSignal("grants");
  const runsAlone = withSignal("runs-alone");
  const labelOf = (file: SkillGithubPreview["files"][number]) => {
    if (file.change === "removed") return { warn: false, text: gt`Taken out` };
    if (file.text === null) {
      return {
        warn: true,
        text: gt`Yunoo cannot show this file: ${{ type: file.type === "" ? "?" : file.type }}, ${{ size: formatBytes(file.size, locale) }}`,
      };
    }
    // Every alert of the file; rights and commands run by themselves are said once, at the top.
    const alerts = file.signals.flatMap((signal) => {
      switch (signal) {
        case "unknown-setting":
          return [gt`Settings Yunoo does not know: ${{ names: file.settings.join(", ") }}`];
        case "odd-header":
          return [gt`Unusual header`];
        case "hidden":
          return [gt`Contains hidden characters`];
        case "lookalike":
          return [gt`Letters that pass for others`];
        case "code-letters":
          return [gt`Unusual letters in code`];
        case "script":
          return [gt`A script the bot could run`];
        case "commands":
          return [gt`Commands for the bot to run`];
        default:
          return [];
      }
    });
    if (alerts.length > 0) return { warn: true, text: alerts.join(" · ") };
    return file.addresses.length > 0
      ? { warn: false, text: gt`Names ${{ hosts: file.addresses.join(", ") }}` }
      : file.path === "SKILL.md"
        ? { warn: false, text: gt`The instructions` }
        : { warn: false, text: gt`A file the bot reads` };
  };
  return (
    <div className="flex flex-col gap-4">
      {/* The source, exact: owner, repository, folder and commit. */}
      <p className="font-mono text-xs break-all text-muted-foreground">
        {/* oxlint-disable-next-line yunoo/no-untranslated-copy -- an address and a commit, not words */}
        {`github.com/${preview.owner}/${preview.repo}${preview.path === "" ? "" : `/${preview.path}`} @ ${preview.commit}`}
      </p>
      {grants.length === 0 && runsAlone.length === 0 ? null : (
        <div role="alert" className="flex flex-col gap-1 text-sm">
          {grants.length === 0 ? null : (
            <p>
              <span className="font-medium text-warning-foreground">
                <T>Gives the bot rights</T>
              </span>{" "}
              <span className="font-mono text-xs">{grants.join(", ")}</span>
            </p>
          )}
          {runsAlone.length === 0 ? null : (
            <p>
              <span className="font-medium text-warning-foreground">
                <T>Runs commands by itself</T>
              </span>{" "}
              <span className="font-mono text-xs">{runsAlone.join(", ")}</span>
            </p>
          )}
        </div>
      )}
      <ul>
        {preview.files.map((file) => {
          const label = labelOf(file);
          const shown = open === file.path;
          return (
            <li key={file.path} className="border-b last:border-b-0">
              <button
                type="button"
                aria-expanded={file.text === null ? undefined : shown}
                disabled={file.text === null}
                onClick={() => setOpen(shown ? null : file.path)}
                className="flex w-full items-center gap-3 rounded-lg py-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default"
              >
                <FileTextIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="max-w-[50%] shrink-0 truncate font-mono text-sm">{file.path}</span>
                {file.change === undefined || file.change === "same" ? null : (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {file.change === "added"
                      ? gt`New`
                      : file.change === "changed"
                        ? gt`Changed`
                        : null}
                  </span>
                )}
                <span
                  className={
                    label.warn
                      ? "min-w-0 flex-1 text-end text-sm text-warning-foreground"
                      : "min-w-0 flex-1 text-end text-sm text-muted-foreground"
                  }
                >
                  {label.text}
                </span>
                {file.text === null ? null : (
                  <ChevronDownIcon
                    aria-hidden
                    className={
                      shown
                        ? "size-4 rotate-180 text-muted-foreground"
                        : "size-4 text-muted-foreground"
                    }
                  />
                )}
              </button>
              {shown && file.text !== null ? <FileText text={file.text} /> : null}
            </li>
          );
        })}
      </ul>
      {preview.skipped.length === 0 ? null : (
        <p className="text-sm text-muted-foreground">
          {preview.skipped.length <= SKIPPED_SHOWN
            ? gt`Hidden files not copied, which the skill may need: ${{ files: preview.skipped.join(", ") }}`
            : gt`Hidden files not copied, which the skill may need: ${{ files: preview.skipped.slice(0, SKIPPED_SHOWN).join(", ") }} and ${{ count: preview.skipped.length - SKIPPED_SHOWN }} others`}
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        <T>Read each file: Yunoo cannot tell whether a skill is safe.</T>
      </p>
    </div>
  );
}

/**
 * "From GitHub": an address, then everything the repository holds at one commit, then which bots
 * get it, none by default. Nothing is installed before the last button.
 */
export function SkillFromGithub(props: {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<Bot>;
  readonly onClose: () => void;
  readonly onInstalled: (name: string) => void;
}) {
  const id = useId();
  const read = useAtomCommand(botEnvironment.githubPreview, { reportFailure: false });
  const install = useAtomCommand(botEnvironment.githubInstall, { reportFailure: false });
  const [address, setAddress] = useState("");
  const [preview, setPreview] = useState<SkillGithubPreview | null>(null);
  const [step, setStep] = useState<"address" | "review" | "bots">("address");
  const [chosen, setChosen] = useState<ReadonlyArray<BotId>>([]);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const problemOf = useGithubProblem();
  const failed = (result: Parameters<typeof squashAtomCommandFailure>[0]) =>
    setProblem(problemOf(result));

  const readAddress = async (value: string, ref?: string) => {
    if (value.trim() === "" || pending) return;
    setPending(true);
    setProblem(null);
    const result = await read({
      environmentId: props.environmentId,
      input: { address: value.trim(), ...(ref === undefined ? {} : { ref }) },
    });
    setPending(false);
    if (result._tag !== "Success") return failed(result);
    setPreview(result.value);
    if (result.value.candidates.length === 0 && result.value.refs.length === 0) setStep("review");
  };
  const installIt = async () => {
    if (preview === null) return;
    setPending(true);
    setProblem(null);
    const result = await install({
      environmentId: props.environmentId,
      input: { id: preview.id, botIds: chosen },
    });
    setPending(false);
    if (result._tag !== "Success") return failed(result);
    props.onInstalled(preview.name);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-[640px]">
        {step === "bots" && preview !== null ? (
          <BotsStep
            name={preview.name}
            environmentId={props.environmentId}
            bots={props.bots}
            chosen={chosen}
            onChosen={setChosen}
            pending={pending}
            onCancel={() => setStep("review")}
            onSave={() => void installIt()}
          />
        ) : step === "review" && preview !== null ? (
          <>
            <DialogHeader>
              <DialogTitle>{preview.name}</DialogTitle>
              {preview.description === "" ? null : (
                <DialogDescription>{preview.description}</DialogDescription>
              )}
            </DialogHeader>
            <DialogPanel>
              <GithubReview preview={preview} />
              <p className="mt-4 text-sm text-muted-foreground">
                <T>
                  Copied as it is from commit <Var>{preview.commit.slice(0, 7)}</Var>. An update of
                  the repository changes nothing here without you.
                </T>
              </p>
            </DialogPanel>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setStep("address")}>
                <T>Back</T>
              </Button>
              <Button onClick={() => setStep("bots")}>
                <T>Next</T>
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                <T>Install a skill from GitHub</T>
              </DialogTitle>
              <DialogDescription>
                <T>
                  A public repository. You read everything it holds before anything is installed.
                </T>
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void readAddress(address);
                }}
              >
                <label htmlFor={`${id}-address`} className="text-sm font-medium">
                  <T>The repository's address</T>
                </label>
                <InputGroup variant="filled" size="xl">
                  <InputGroupInput
                    id={`${id}-address`}
                    value={address}
                    placeholder="github.com/owner/repo"
                    onChange={(event) => setAddress(event.currentTarget.value)}
                  />
                </InputGroup>
              </form>
              {preview === null || preview.refs.length === 0 ? null : (
                <div className="mt-4 flex flex-col gap-2">
                  <p className="text-sm">
                    <T>This address can name more than one branch or tag. Which one?</T>
                  </p>
                  <ul>
                    {preview.refs.map((ref) => (
                      <li key={ref}>
                        <Button
                          variant="ghost"
                          className="w-full justify-start"
                          onClick={() => void readAddress(address, ref)}
                        >
                          <span className="font-mono">{ref}</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {preview === null || preview.candidates.length === 0 ? null : (
                <div className="mt-4 flex flex-col gap-2">
                  <p className="text-sm">
                    <T>This repository holds several skills. Which one?</T>
                  </p>
                  <ul>
                    {preview.candidates.map((folder) => (
                      <li key={folder}>
                        <Button
                          variant="ghost"
                          className="w-full justify-start"
                          onClick={() =>
                            void readAddress(
                              `${preview.owner}/${preview.repo}/tree/${preview.commit}/${folder}`,
                            )
                          }
                        >
                          <span className="font-mono">{folder}</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {problem === null ? null : (
                <p role="alert" className="mt-3 text-sm text-destructive-foreground">
                  {problem}
                </p>
              )}
            </DialogPanel>
            <DialogFooter>
              <Button variant="ghost" onClick={props.onClose}>
                <T>Cancel</T>
              </Button>
              <Button
                disabled={pending || address.trim() === ""}
                onClick={() => void readAddress(address)}
              >
                {pending ? <T>Reading…</T> : <T>Read it</T>}
              </Button>
            </DialogFooter>
          </>
        )}
        {step !== "address" && problem !== null ? (
          <p role="alert" className="mx-6 mb-4 text-sm text-destructive-foreground">
            {problem}
          </p>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

/**
 * On an installed skill's page: where it came from on GitHub, and, when its folder there moved on,
 * the changes to review before anything is replaced. Nothing updates by itself.
 */
export function SkillGithubUpdates(props: {
  readonly environmentId: EnvironmentId;
  readonly name: BotSkillName;
}) {
  const gt = useGT();
  const query = useSkillGithubUpdate(props.environmentId, props.name);
  const update = query.data;
  const readUpdate = useAtomCommand(botEnvironment.githubUpdatePreview, { reportFailure: false });
  const install = useAtomCommand(botEnvironment.githubInstall, { reportFailure: false });
  const goBack = useAtomCommand(botEnvironment.githubGoBack, { reportFailure: false });
  const [preview, setPreview] = useState<SkillGithubPreview | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const problemOf = useGithubProblem();
  if (update === null || update === undefined) return null;
  // A refusal stays said, even once no update is offered any more.
  if (
    update.newer === null &&
    !update.replaced &&
    update.updatedFrom === null &&
    problem === null
  ) {
    return null;
  }
  const failed = (result: Parameters<typeof squashAtomCommandFailure>[0]) =>
    setProblem(problemOf(result));
  return (
    <section className="flex flex-col gap-2 rounded-xl border px-4 py-3">
      {update.replaced ? (
        <p className="text-sm text-warning-foreground">
          <T>
            The repository <Var>{`${update.owner}/${update.repo}`}</Var> changed owner or was
            replaced: Yunoo offers no more updates from it.
          </T>
        </p>
      ) : null}
      {update.updatedFrom === null ? null : (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>
            <T>
              Updated from commit <Var>{update.updatedFrom.slice(0, 7)}</Var>.
            </T>
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={async () => {
              setProblem(null);
              setPending(true);
              // What is there now is backed up first.
              const result = await goBack({
                environmentId: props.environmentId,
                input: { name: props.name },
              });
              setPending(false);
              if (result._tag !== "Success") failed(result);
              query.refresh();
            }}
          >
            <T>Go back to the version before</T>
          </Button>
        </div>
      )}
      {update.newer === null ? null : (
        <p className="text-sm">
          <T>
            A new version is on GitHub, at commit <Var>{update.newer.slice(0, 7)}</Var>.
          </T>
        </p>
      )}
      {update.newer === null ? null : (
        <div>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              setProblem(null);
              const result = await readUpdate({
                environmentId: props.environmentId,
                input: { name: props.name },
              });
              setPending(false);
              if (result._tag === "Success") setPreview(result.value);
              else failed(result);
            }}
          >
            <T>See the changes</T>
          </Button>
        </div>
      )}
      {problem === null ? null : (
        <p role="alert" className="text-sm text-destructive-foreground">
          {problem}
        </p>
      )}
      {preview === null ? null : (
        <Dialog open onOpenChange={(open) => !open && setPreview(null)}>
          <DialogPopup className="sm:max-w-[640px]">
            <DialogHeader>
              <DialogTitle>{gt`The new version of ${{ name: preview.name }}`}</DialogTitle>
              {preview.description === "" ? null : (
                <DialogDescription>{preview.description}</DialogDescription>
              )}
            </DialogHeader>
            <DialogPanel>
              {preview.renamed === null ? null : (
                <p className="mb-4 text-sm text-warning-foreground">
                  {gt`This version is named ${{ name: preview.name }}, not ${{ old: preview.renamed }}: Yunoo does not put it in place of ${{ old2: preview.renamed }}.`}
                </p>
              )}
              <GithubReview preview={preview} />
              <p className="mt-4 text-sm text-muted-foreground">
                <T>Yunoo keeps a copy of the old files before it replaces them.</T>
              </p>
            </DialogPanel>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setPreview(null)}>
                <T>Not now</T>
              </Button>
              <Button
                disabled={pending || preview.renamed !== null}
                onClick={async () => {
                  setPending(true);
                  const result = await install({
                    environmentId: props.environmentId,
                    input: { id: preview.id, botIds: [] },
                  });
                  setPending(false);
                  // Changed here meanwhile: nothing replaced, the window closes on what is said.
                  if (result._tag === "Success" || isChangedHere(result)) setPreview(null);
                  if (result._tag !== "Success") failed(result);
                  query.refresh();
                }}
              >
                <T>Update</T>
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
    </section>
  );
}
