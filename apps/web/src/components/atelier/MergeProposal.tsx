import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { threadRuntimeIsActive } from "@yunoo/client-runtime/state/shell";
import type { Bot, EnvironmentId, SkillDraft } from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { botEnvironment } from "~/state/bots";
import { useQuietThreadShell } from "~/state/entities";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { SimpleThread } from "./SimpleThread";

/** A line counts as the base's when the base has it, spaces aside. */
const lineKey = (line: string) => line.trim();

/**
 * The version a bot proposes from all of them: its two sentences beside the SKILL.md, the lines
 * that came from the other versions marked. Nothing is written until it is kept; "Ask for
 * another version" opens the line to the bot.
 */
export function MergeProposal(props: {
  readonly environmentId: EnvironmentId;
  readonly draft: SkillDraft;
  readonly bot: Bot | undefined;
  /** The SKILL.md the marks are against: the version the page reads. */
  readonly base: string;
  readonly others: number;
  /** What each version is called on the page, by its path. */
  readonly versionNames: ReadonlyMap<string, string>;
  /** Why it is still open after it was kept: a folder could not take it. */
  readonly notice: string | null;
  readonly onClose: () => void;
  /** Resolves to what went wrong, said in the window. */
  /** With the token of the draft as the window read it; resolves to what went wrong. */
  readonly onKeep: (draftToken: string) => Promise<string | null>;
}) {
  const gt = useGT();
  const m = useMessages();
  const read = useAtomCommand(botEnvironment.readSkillDraft, { reportFailure: false });
  const ref = { botId: props.draft.botId, id: props.draft.id };
  const threadRef = scopeThreadRef(props.environmentId, props.draft.threadId);
  const shell = useQuietThreadShell(threadRef);
  const running = threadRuntimeIsActive(shell?.runtime);
  const [text, setText] = useState<string | null>(null);
  const [files, setFiles] = useState<ReadonlyArray<string>>([]);
  const [token, setToken] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const [keepProblem, setKeepProblem] = useState<string | null>(null);
  const wasRunning = useRef<boolean | null>(null);
  const load = () =>
    read({ environmentId: props.environmentId, input: ref }).then((result) => {
      if (result._tag !== "Success") {
        setProblem(
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Something went wrong.`,
        );
        return;
      }
      setProblem(null);
      setText(result.value.files.find((file) => file.path === "SKILL.md")?.content ?? "");
      setFiles(result.value.files.map((file) => file.path));
      setToken(result.value.token);
    });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the bot writes the draft on disk: it is read when the window opens and each time the bot's turn ends
  useEffect(() => {
    if (wasRunning.current === running) return;
    const first = wasRunning.current === null;
    wasRunning.current = running;
    if (!first && running) return;
    void load();
  });
  const base = new Set(props.base.split("\n").map(lineKey));
  const lines = (text ?? "").split("\n");
  const name = props.bot?.name ?? "";
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-[1280px] lg:h-[calc(100dvh-4rem)]">
        <DialogHeader>
          <DialogTitle>{gt`The version by ${{ name }}`}</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 gap-6 px-6 pt-1 pb-1">
          <div className="hidden w-96 shrink-0 flex-col gap-4 md:flex">
            <SimpleThread
              environmentId={props.environmentId}
              threadRef={threadRef}
              bot={props.bot}
              reply={asking}
              hideFirstRequest
            />
            <p className="text-sm text-muted-foreground">
              {gt`Marked lines come from the ${{ count: props.others }} other versions.`}
            </p>
            {text === null ? null : (
              <ul className="flex flex-col gap-2 text-sm">
                {(props.draft.merge?.versions ?? []).map((version) => {
                  const left = version.files.filter((file) => !files.includes(file));
                  return (
                    <li key={version.path}>
                      <span className="font-medium">
                        {props.versionNames.get(version.path) ?? version.path}
                      </span>
                      <span className="block font-mono text-xs break-all text-muted-foreground">
                        {version.files.join(", ")}
                      </span>
                      {left.length === 0 ? null : (
                        <span className="block text-xs text-warning-foreground">
                          {gt`Not taken: ${{ files: left.join(", ") }}`}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="flex min-h-0 min-w-0 flex-1 overflow-y-auto rounded-2xl border bg-background py-4 font-mono text-xs leading-6">
            {text === null ? (
              <p className="px-6 font-sans text-sm text-muted-foreground">
                {problem ?? gt`${{ name }} is reading the versions.`}
              </p>
            ) : (
              <ol className="w-full">
                {lines.map((line, index) => {
                  const marked = lineKey(line) !== "" && !base.has(lineKey(line));
                  return (
                    <li
                      // oxlint-disable-next-line react/no-array-index-key -- a line's number is what tells it apart in a file
                      key={index}
                      data-marked={marked || undefined}
                      className="flex border-s-2 border-transparent pe-6 data-marked:border-success data-marked:bg-success/10"
                    >
                      <span
                        aria-hidden
                        className="w-12 shrink-0 pe-4 text-end text-muted-foreground/60 select-none"
                      >
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
                        {marked ? (
                          <span className="sr-only">{gt`From another version: `}</span>
                        ) : null}
                        {line}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>
        {(keepProblem ?? props.notice) === null ? null : (
          <p role="alert" className="px-6 text-sm text-destructive-foreground">
            {keepProblem ?? props.notice}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={running} onClick={() => setAsking(true)}>
            <T>Ask for another version</T>
          </Button>
          <Button
            disabled={running || keeping || token === null || text === null || text.trim() === ""}
            onClick={async () => {
              if (token === null) return;
              setKeeping(true);
              const problem = await props.onKeep(token);
              setKeepProblem(problem);
              // It may have changed since it was read: what the window shows is read again.
              if (problem !== null) await load();
              setKeeping(false);
            }}
          >
            <T>Keep this version</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
