import { markdownBareLinks } from "../../lib/markdownDocument";

export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** A draft as the editor has it. */
export interface DraftEdit {
  readonly value: string;
  readonly selection: TextRange;
  /** Android: what the edit wrote over, in the text before it. */
  readonly replaced?: TextRange | null;
}

/** The draft an edit is made to, as the app has it. */
export interface ShownDraft {
  readonly value: string;
  readonly selection?: TextRange | undefined;
}

/** An address of the draft, as the native editor draws it. */
export interface ComposerLinkToken extends TextRange {
  /** What the native editors call a chip that opens when pressed. */
  readonly type: "context";
  readonly source: string;
  readonly label: string;
  readonly detail: string;
  readonly accent: string;
  readonly iconUri: string | null;
  readonly tintsIcon: boolean;
  /** The frame and marks of a badge, in the only colors the native editors read: `#rrggbbaa`. */
  readonly badge: {
    readonly fill: string;
    readonly line: string;
    readonly detail: string;
    readonly icon: string;
  };
}

/** The editor's chips with the links among them; what is already a chip stays one. */
export function withLinkTokens<Token extends TextRange>(
  chips: ReadonlyArray<Token>,
  links: ReadonlyArray<ComposerLinkToken>,
): ReadonlyArray<Token | ComposerLinkToken> {
  if (links.length === 0) return chips;
  return [
    ...chips,
    ...links.filter(
      (link) => !chips.some((chip) => chip.start < link.end && chip.end > link.start),
    ),
  ].sort((left, right) => left.start - right.start);
}

/** What can close a sentence or a quote right after an address, without being part of it. */
const CLOSING = /^[.,;:!?)\]}"'»”’…*_~]*/;

const isSamePlace = (left: TextRange, right: TextRange) =>
  left.start === right.start && left.end === right.end;

const moved = ({ start, end }: TextRange, by: number): TextRange => ({
  start: start + by,
  end: end + by,
});

/** What one edit replaced: `value` from `start` to `end`, where the text before it had `was`. */
interface Change extends TextRange {
  readonly wasEnd: number;
  /**
   * Whether it was made where the caret or the selection was. The texts alone do not say if a
   * longer address was pasted over one or its last letters were typed after it.
   */
  readonly isKnown: boolean;
}

function changeOf(before: string, { value, selection }: DraftEdit, was: TextRange): Change {
  const shortest = Math.min(before.length, value.length);
  const after = value.length - selection.end;
  const isKnown = after === before.length - was.end && value.endsWith(before.slice(was.end));
  let tail = 0;
  if (isKnown || (after <= shortest && before.endsWith(value.slice(selection.end)))) {
    tail = after;
  } else {
    while (tail < shortest && before.at(-1 - tail) === value.at(-1 - tail)) tail += 1;
  }
  const latest = Math.min(shortest - tail, isKnown ? was.start : shortest);
  let head = 0;
  while (head < latest && before[head] === value[head]) head += 1;
  return { start: head, end: value.length - tail, wasEnd: before.length - tail, isKnown };
}

/** What turns text into code, a link, a formula or a table, for its line or the lines after it. */
const MARKUP = /[`~[\]<$\\|]/;
/** Words that no address is part of. */
const PLAIN_WORDS = /^(?!.*www\.)[\p{L}\p{M}\p{N} .,;:!?'’"()-]*$/iu;

/** Read from the end: a regular expression tries every place of a long text without a space. */
function lastWord(text: string) {
  let start = text.length;
  while (start > 0 && !/\s/.test(text[start - 1]!)) start -= 1;
  return text.slice(start);
}

/**
 * Whether `text` from `start` to `end`, with the rest of the words it touches, is in the middle of
 * a line of prose: writing there changes no address, nor what the text around it is.
 */
function isProse(text: string, start: number, end: number) {
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = text.indexOf("\n", end);
  const before = text.slice(lineStart, start);
  const after = text.slice(end, lineEnd === -1 ? undefined : lineEnd);
  const words = `${lastWord(before)}${text.slice(start, end)}${/^\S*/.exec(after)![0]}`;
  return (
    /\p{L}/u.test(before) && PLAIN_WORDS.test(words) && !MARKUP.test(before) && !MARKUP.test(after)
  );
}

/** The spaces that make a badge true again; none when its address can only be text. */
function spacesFor(value: string, { start, end }: TextRange): ReadonlyArray<number> {
  const after = value.slice(end).split("\n", 1)[0]!;
  // Against a backtick, which closes a code, and inside `<address>`, a space never goes.
  if (after.startsWith("`") || (value[start - 1] === "<" && after.startsWith(">"))) return [];
  const closing = CLOSING.exec(after)![0].length;
  const ends = [closing, 0].flatMap((at) => (/^\S/.test(after.slice(at)) ? [end + at] : []));
  const before = /[^\s<([`]/.test(value[start - 1] ?? " ") ? [start] : [];
  const choices = [
    ...ends.map((at) => [at]),
    ...(before.length === 0 ? [] : [before, ...ends.map((at) => [...before, at])]),
  ];
  return (
    choices.find((places) => {
      const spaced = places.reduceRight(
        (text, at) => `${text.slice(0, at)} ${text.slice(at)}`,
        value,
      );
      const place = places.includes(start) ? { start: start + 1, end: end + 1 } : { start, end };
      return markdownBareLinks(spaced).some((link) => isSamePlace(link, place));
    }) ?? []
  );
}

interface EditedBadge extends TextRange {
  /** Whether what was written may touch it. Only a space next to it can then be what it lacks. */
  readonly isNear: boolean;
}

/**
 * Keeps every badge true: the address the bot receives, and the badge the sent message shows, are
 * its own. Text written against it would lengthen the address, so a space parts them; in code, or
 * as the target of a Markdown link, the address is text.
 */
function repaired(edit: DraftEdit, badges: ReadonlyArray<EditedBadge>) {
  let { value, selection } = edit;
  let kept = [...badges];
  for (;;) {
    const links = markdownBareLinks(value);
    const isTrue = (badge: TextRange) => links.some((link) => isSamePlace(link, badge));
    const broken = kept.find((badge) => badge.isNear && !isTrue(badge));
    if (broken === undefined) return { value, selection, badges: kept.filter(isTrue) };
    const spaces = spacesFor(value, broken);
    if (spaces.length === 0) {
      kept = kept.map((badge) => (badge === broken ? { ...badge, isNear: false } : badge));
    }
    for (const at of [...spaces].reverse()) {
      value = `${value.slice(0, at)} ${value.slice(at)}`;
      kept = kept.map((badge) => (badge.start >= at ? { ...badge, ...moved(badge, 1) } : badge));
      // A caret at that place stays before the space, so the next Backspace reaches the badge.
      selection = {
        start: selection.start > at ? selection.start + 1 : selection.start,
        end: selection.end > at ? selection.end + 1 : selection.end,
      };
    }
  }
}

const within = ({ start, end }: TextRange, length: number): TextRange => ({
  start: Math.min(start, length),
  end: Math.min(end, length),
});

/**
 * Which addresses of a draft are badges. The draft stays plain text: a badge is only how its
 * address is drawn, and a draft that comes back, or that the app writes, has them all. An address
 * being typed is text until a space follows it, so it cannot freeze half written.
 */
export class ComposerLinks {
  /** By text: a render may still ask for the draft of the edit before. */
  readonly #badges = new Map<string, ReadonlyArray<TextRange>>();
  #latest = "";
  /** The draft after the last edit, with the caret or the selection of the editor since. */
  #edited: DraftEdit = { value: "", selection: { start: 0, end: 0 } };
  /** That edit as the editor made it, which it has until it shows the spaces added. */
  #unspaced: DraftEdit | null = null;
  /** A selection that has just closed at its end, as Android does before it writes over one. */
  #closed: TextRange | null = null;

  #remember(value: string, badges: ReadonlyArray<TextRange>) {
    this.#badges.set(value, badges);
    this.#latest = value;
  }

  badgesOf(value: string): ReadonlyArray<TextRange> {
    const known = this.#badges.get(value);
    if (known !== undefined && value !== this.#latest) return known;
    const badges = known ?? markdownBareLinks(value).map(({ start, end }) => ({ start, end }));
    // The latest draft is shown, so an older text that comes back is one the app writes.
    this.#badges.clear();
    this.#remember(value, badges);
    return badges;
  }

  /** The caret or the selection has moved in the editor. */
  select(selection: TextRange) {
    const was = this.#edited.selection;
    const hasClosed =
      was.start < was.end && selection.start === was.end && selection.end === was.end;
    this.#closed = hasClosed ? was : null;
    this.#edited = { ...this.#edited, selection };
  }

  /** What the draft becomes when someone edits it, for the editor to show. */
  edit(edit: DraftEdit, shown: ShownDraft): DraftEdit {
    const before = shown.value;
    if (before !== this.#edited.value) {
      this.#edited = {
        value: before,
        selection: within(shown.selection ?? this.#edited.selection, before.length),
      };
      this.#unspaced = null;
      this.#closed = null;
    }
    const closed = this.#closed;
    const was =
      closed !== null && edit.replaced != null && isSamePlace(closed, edit.replaced)
        ? closed
        : this.#edited.selection;
    const settled = this.#settle(this.#spaced(edit), before, was);
    this.#unspaced = settled.value === edit.value ? null : edit;
    this.#edited = { value: settled.value, selection: settled.selection };
    this.#closed = null;
    return settled.value === edit.value ? edit : settled;
  }

  /** What was written before the editor had shown the spaces, written in the draft with them. */
  #spaced(edit: DraftEdit): DraftEdit {
    if (this.#unspaced === null) return edit;
    const change = changeOf(this.#unspaced.value, edit, this.#unspaced.selection);
    const caret = this.#unspaced.selection.end;
    if (!change.isKnown || change.start !== caret || change.end === caret) return edit;
    const { value, selection } = this.#edited;
    const written = edit.value.slice(change.start, change.end);
    const end = selection.end + written.length;
    return {
      value: value.slice(0, selection.end) + written + value.slice(selection.end),
      selection: { start: end, end },
    };
  }

  #settle(edit: DraftEdit, before: string, was: TextRange): DraftEdit {
    if (edit.value === before) return edit;
    const change = changeOf(before, edit, was);
    const by = change.end - change.wasEnd;
    const badges = this.#badges.get(before) ?? markdownBareLinks(before);
    const ahead = badges.filter(({ end }) => end <= change.start);
    const behind = badges
      .filter(({ start }) => start >= change.wasEnd)
      .map((badge) => moved(badge, by));
    // Reading a long draft takes longer than the time between two letters.
    if (
      isProse(before, change.start, change.wasEnd) &&
      isProse(edit.value, change.start, change.end)
    ) {
      this.#remember(edit.value, [...ahead, ...behind]);
      return edit;
    }
    const pasted = markdownBareLinks(edit.value.slice(change.start, change.end)).map((link) =>
      moved(link, change.start),
    );
    // A badge that does not form is better than a space inside an address.
    const near = change.isKnown ? [ahead.at(-1), pasted[0], pasted.at(-1), behind[0]] : [];
    const {
      value,
      selection,
      badges: kept,
    } = repaired(
      edit,
      [...ahead, ...pasted, ...behind].map((badge) => ({ ...badge, isNear: near.includes(badge) })),
    );
    const caret = selection.start;
    const typed = markdownBareLinks(value).filter((link) => {
      if (kept.some((badge) => isSamePlace(badge, link))) return false;
      const end = link.end + CLOSING.exec(value.slice(link.end))![0].length;
      return /\s/.test(value[end] ?? "") && (caret < link.start || caret > end);
    });
    this.#remember(
      value,
      [...kept, ...typed]
        .map(({ start, end }) => ({ start, end }))
        .sort((left, right) => left.start - right.start),
    );
    return { value, selection };
  }
}
