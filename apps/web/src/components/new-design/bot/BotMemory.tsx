import { withoutNoteLinks } from "@yunoo/client-runtime/state/bot-memory";
import type { Bot, BotMemoryPath, EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react";
import { FileTextIcon, FolderIcon } from "lucide-react";
import { useState } from "react";

import { useBotMemory } from "~/state/bots";
import type { MemoryEntry } from "../../bots/botProfile.logic";
import ChatMarkdown from "../../ChatMarkdown";
import { useRevealBotMemory } from "../../settings/BotSettingsPanel";
import { EmptyState } from "../EmptyState";
import { ListRow } from "../ListRow";
import { PageButton } from "../PageButton";
import { PageListHeading } from "../PageList";
import { useDayText } from "./botTimes";
import { withoutTitle } from "./memoryText";

const INDEX = "MEMORY.md" as BotMemoryPath;

/** One text of the memory, with its name and its day. */
function MemoryText(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  /** Null for the index. */
  readonly note: MemoryEntry | null;
  readonly folder: string | null;
}) {
  const gt = useGT();
  const dayText = useDayText();
  const { bot, environmentId, note } = props;
  const memory = useBotMemory(environmentId, bot.id, note?.path ?? INDEX);
  const reveal = useRevealBotMemory(environmentId, props.folder);
  const title = note?.title ?? gt({ context: "what lists a bot's notes" })`The index`;
  return (
    <article
      aria-label={title}
      className="flex min-h-68 min-w-0 flex-col rounded-nd-panel border border-nd-line"
    >
      <div className="min-w-0 flex-1 px-4.5 py-4">
        <h2 className="text-sm font-semibold text-nd-text">{title}</h2>
        {note?.date ? (
          <p className="text-xs text-nd-text-faint">
            {gt`Noted on ${{ date: dayText(note.date) }}`}
          </p>
        ) : null}
        <div className="mt-3">
          {memory.data === null ? (
            memory.error ? (
              <p className="text-nd-text-muted">{memory.error}</p>
            ) : null
          ) : (
            <ChatMarkdown
              text={
                note === null
                  ? withoutNoteLinks(memory.data)
                  : withoutTitle(memory.data, note.title)
              }
              cwd={undefined}
              parseRawHtml={false}
            />
          )}
        </div>
      </div>
      <footer className="flex min-h-11.5 items-center gap-3 border-t border-nd-line py-2 ps-4.5 pe-2.5 text-xs text-nd-text-faint">
        <span className="min-w-0 flex-1">
          {gt`These notes are in ${{ name: bot.name }}'s folder. To change one, ask ${{ name: bot.name }}.`}
        </span>
        {reveal === null ? null : (
          <PageButton onClick={reveal.reveal}>
            <FolderIcon aria-hidden />
            {gt`Open the folder`}
          </PageButton>
        )}
      </footer>
    </article>
  );
}

/** What a bot keeps from one thread to the next: its notes, and the one that is open. */
export function BotMemory(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly memory: ReturnType<typeof useBotMemory>;
  /** Latest first. */
  readonly notes: ReadonlyArray<MemoryEntry>;
  readonly folder: string | null;
  /** The note to open first; the latest one without it. */
  readonly initialPath: BotMemoryPath | null;
}) {
  const gt = useGT();
  const dayText = useDayText();
  const { bot, memory, notes } = props;
  const [chosen, setChosen] = useState<BotMemoryPath | null>(props.initialPath);
  if (memory.data === null) {
    return memory.error ? <EmptyState title={memory.error} /> : null;
  }
  if (memory.data.trim() === "") {
    return (
      <EmptyState
        title={gt`Nothing remembered yet`}
        description={gt`What ${{ name: bot.name }} learns is kept here between threads.`}
      />
    );
  }
  const open =
    chosen === INDEX ? null : (notes.find((note) => note.path === chosen) ?? notes[0] ?? null);
  return (
    <div className="grid grid-cols-[15.5rem_minmax(0,1fr)] gap-5 max-md:grid-cols-1">
      <nav aria-label={gt`Memory`} className="min-w-0">
        <ListRow
          icon={<FileTextIcon aria-hidden />}
          label={gt({ context: "what lists a bot's notes" })`The index`}
          selected={open === null}
          onClick={() => setChosen(INDEX)}
        />
        {notes.length === 0 ? null : (
          <PageListHeading>
            {gt`${plural(
              { count: notes.length },
              {
                one: part`${{ count: notes.length }} note`,
                other: part`${{ count: notes.length }} notes`,
              },
            )}`}
          </PageListHeading>
        )}
        {notes.map((note) => (
          <ListRow
            key={note.path}
            className="mb-0.5"
            label={note.title}
            description={note.date === null ? note.path : dayText(note.date)}
            selected={note === open}
            onClick={() => setChosen(note.path)}
          />
        ))}
      </nav>
      <MemoryText
        key={open?.path ?? INDEX}
        environmentId={props.environmentId}
        bot={bot}
        note={open}
        folder={props.folder}
      />
    </div>
  );
}
