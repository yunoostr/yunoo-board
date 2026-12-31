import { StackActions, type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { type MemoryEntry, withoutNoteLinks } from "@yunoo/client-runtime/state/bot-memory";
import { BotId, BotMemoryPath, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";
import { botEnvironment } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { NdRow } from "../NdRow";
import { latestNotes, noteDayText } from "./bot-notes.logic";
import { type BotReadingParams, BotReadingPage, BotReadingText } from "./BotReading";

const MEMORY_INDEX = BotMemoryPath.make("MEMORY.md");

type BotNoteParams = BotReadingParams & {
  /** Left out for the index itself. */
  readonly note?: { readonly path: string; readonly title: string } | undefined;
};

function useBotMemory(params: BotReadingParams, path: BotMemoryPath) {
  return useEnvironmentQuery(
    botEnvironment.memory({
      environmentId: EnvironmentId.make(params.environmentId),
      input: { id: BotId.make(params.botId), path },
    }),
  );
}

function useOpenNote(params: BotReadingParams) {
  const navigation = useNavigation();
  return (note?: MemoryEntry) =>
    navigation.dispatch(
      StackActions.push("BotNote", {
        environmentId: params.environmentId,
        botId: params.botId,
        ...(note === undefined ? {} : { note: { path: note.path, title: note.title } }),
      }),
    );
}

function NoteRows(props: {
  readonly params: BotReadingParams;
  readonly notes: ReadonlyArray<MemoryEntry>;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const openNote = useOpenNote(props.params);
  return (
    <>
      <NdRow
        title={gt({ context: "what lists a bot's notes" })`The index`}
        chevron
        onPress={() => openNote()}
      />
      {props.notes.map((note, index) => (
        <NdRow
          // oxlint-disable-next-line react/no-array-index-key -- an index may name one note twice
          key={`${index} ${note.path}`}
          title={note.title}
          subtitle={noteDayText(note, locale)}
          chevron
          onPress={() => openNote(note)}
        />
      ))}
    </>
  );
}

/** What a bot keeps from one thread to the next: its notes, read-only. */
export function BotMemoryPage({ route }: StaticScreenProps<BotReadingParams>) {
  const gt = useGT();
  const { params } = route;
  const memory = useBotMemory(params, MEMORY_INDEX);
  return (
    <BotReadingPage
      params={params}
      title={gt`Memory`}
      text={memory.data}
      error={memory.error}
      empty={gt`This bot has no memory yet.`}
    >
      {(text) => {
        const notes = latestNotes(text);
        return notes.length === 0 ? (
          <BotReadingText params={params}>{withoutNoteLinks(text)}</BotReadingText>
        ) : (
          <NoteRows params={params} notes={notes} />
        );
      }}
    </BotReadingPage>
  );
}

/** One note of a bot, or the index that lists them. */
export function BotNotePage({ route }: StaticScreenProps<BotNoteParams>) {
  const gt = useGT();
  const { params } = route;
  const { note } = params;
  const memory = useBotMemory(
    params,
    note === undefined ? MEMORY_INDEX : BotMemoryPath.make(note.path),
  );
  return (
    <BotReadingPage
      params={params}
      title={note?.title ?? gt({ context: "what lists a bot's notes" })`The index`}
      text={memory.data}
      error={memory.error}
      empty={gt`This note is empty.`}
    >
      {(text) => (
        <BotReadingText params={params}>
          {note === undefined ? withoutNoteLinks(text) : text}
        </BotReadingText>
      )}
    </BotReadingPage>
  );
}
