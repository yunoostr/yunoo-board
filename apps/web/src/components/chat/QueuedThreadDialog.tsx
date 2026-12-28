import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  awaitableThreads,
  queuedThreadLinkLabel,
  queuedThreadLoopSentence,
  queuedThreadView,
} from "@yunoo/client-runtime/state/queued-thread";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { resolveThreadDot, type ThreadDotState } from "@yunoo/client-runtime/state/thread-dot";
import type { ThreadId } from "@yunoo/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useBotsOf } from "~/state/bots";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { ThreadDot } from "../ThreadDot";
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

/** Past this many threads, the list gets a search field. */
const SEARCH_FROM = 8;

interface Choice {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly state: ThreadDotState | null;
  /** Its group or project, when the queued thread is not in it. */
  readonly place: string | null;
  /** Said when the dot alone would not tell: the thread will never finish. */
  readonly note: string | null;
}

/** Chooses the threads a queued one starts after. Saving puts a removed one back in the queue. */
export function QueuedThreadDialog(props: {
  readonly thread: EnvironmentThreadShell;
  readonly onClose: () => void;
}) {
  const { thread, onClose } = props;
  const gt = useGT();
  const messages = useMessages();
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const { bots } = useBotsOf(thread.environmentId);
  const updateQueue = useOrchestrationCommand(threadEnvironment.updateQueue, {
    reportFailure: false,
  });
  // What was chosen when it opened stays first in the list, so no row moves under the pointer.
  const [opened] = useState(thread);
  const [chosen, setChosen] = useState<ReadonlySet<ThreadId>>(
    () => new Set(thread.source.queue?.waitsFor.map((link) => link.threadId)),
  );
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const candidates = awaitableThreads(
    opened,
    threads,
    new Set(bots.flatMap((bot) => (bot.mainThreadId === undefined ? [] : [bot.mainThreadId]))),
  );
  const listed = new Set(candidates.map((candidate) => candidate.id));
  const links = queuedThreadView(opened, threads)?.waitsFor ?? [];
  const notes = new Map(
    links.map((link) => [
      link.threadId,
      link.blocker === null ? null : queuedThreadLinkLabel(link, messages),
    ]),
  );
  const choices: ReadonlyArray<Choice> = [
    // Deleted, archived or finished long ago: still there to be taken out.
    ...links
      .filter((link) => !listed.has(link.threadId))
      .map(({ threadId, title, state }) => ({
        threadId,
        title,
        state,
        place: null,
        note: notes.get(threadId) ?? null,
      })),
    ...candidates.map((candidate) => ({
      threadId: candidate.id,
      title: candidate.title,
      state: resolveThreadDot(candidate),
      place:
        candidate.group != null && candidate.group.id !== opened.group?.id
          ? candidate.group.name
          : candidate.projectId === opened.projectId
            ? null
            : (projects.find(
                (project) =>
                  project.environmentId === candidate.environmentId &&
                  project.id === candidate.projectId,
              )?.title ?? null),
      note: notes.get(candidate.id) ?? null,
    })),
  ];
  const needle = query.trim().toLocaleLowerCase();
  const shown = choices.filter(({ title, place }) =>
    `${title} ${place ?? ""}`.toLocaleLowerCase().includes(needle),
  );
  const removed = thread.source.queue?.hold.type === "removed";

  const save = async () => {
    if (saving) return;
    const loop = queuedThreadLoopSentence(thread, [...chosen], threads, messages);
    if (loop !== null) return setError(loop);
    setSaving(true);
    setError(null);
    const result = await updateQueue({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, waitsFor: [...chosen] },
    });
    setSaving(false);
    if (result._tag === "Success") return onClose();
    if (isAtomCommandInterrupted(result)) return;
    setError(
      thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
        gt`Check the connection and try again.`,
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>This thread starts after</T>
          </DialogTitle>
          <DialogDescription>
            {chosen.size === 0 ? (
              <T>With no thread chosen, it starts as soon as a place is free.</T>
            ) : (
              <T>
                It starts by itself once they are all done: pull request merged or, without one,
                thread settled.
              </T>
            )}
          </DialogDescription>
          {/* Outside the form: Enter in the search must not save the choice. */}
          {choices.length > SEARCH_FROM ? (
            <Input
              type="search"
              aria-label={gt`Search threads`}
              placeholder={gt`Search threads`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          ) : null}
        </DialogHeader>
        <DialogPanel>
          <form
            id="queued-thread-form"
            onSubmit={(event) => {
              event.preventDefault();
              // The dialog is inside the composer for React, whose own form must not send.
              event.stopPropagation();
              void save();
            }}
          >
            {shown.length === 0 ? (
              <p role="status" className="py-4 text-center text-sm text-muted-foreground">
                {choices.length === 0 ? (
                  <T>There is no other thread to wait for.</T>
                ) : (
                  <T>No thread matches.</T>
                )}
              </p>
            ) : (
              <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/60 bg-card">
                {shown.map((choice) => (
                  <li key={choice.threadId}>
                    <label className="flex min-h-10 cursor-pointer items-center gap-2.5 px-3 text-sm hover:bg-accent pointer-coarse:min-h-11">
                      <span aria-hidden className="inline-flex size-3.5 shrink-0">
                        {choice.state === null ? null : <ThreadDot state={choice.state} label="" />}
                      </span>
                      <span className="truncate">{choice.title}</span>
                      <span className="min-w-0 flex-1 shrink-[4] truncate text-xs text-muted-foreground">
                        {[choice.place, choice.note].filter((text) => text !== null).join(" · ")}
                      </span>
                      <Checkbox
                        checked={chosen.has(choice.threadId)}
                        disabled={saving}
                        onCheckedChange={(checked) => {
                          setError(null);
                          setChosen((current) => {
                            const next = new Set(current);
                            if (checked) next.add(choice.threadId);
                            else next.delete(choice.threadId);
                            return next;
                          });
                        }}
                      />
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </form>
        </DialogPanel>
        {error === null ? null : (
          <p role="alert" className="px-6 pb-4 text-sm text-destructive wrap-anywhere">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form="queued-thread-form" disabled={saving}>
            {removed ? <T>Put back in the queue</T> : <T>Save</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
