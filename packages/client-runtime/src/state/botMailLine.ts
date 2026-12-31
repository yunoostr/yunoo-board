import {
  botMailEndReplyId,
  type BotMessage,
  type BotMessageLinks,
  type BotMessageType,
  botMailIdFromThreadMessage,
  BotMessageId,
  isEndedWithoutReply,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";

/** The longest text a collapsed line shows, whatever the bot wrote. */
export const BOT_MAIL_LINE_MAX_LENGTH = 160;
/** How much of a body is read for its line; the rest is only shown once it is opened. */
const READ_LENGTH = 4_000;
/** A longer sentence is no line, and is not worth reading through. */
const SENTENCE_MAX_LENGTH = 400;
/** A clear sentence further down than this no longer says what the message is about. */
const OPENING_SENTENCES = 4;

/** Stands for a link or a piece of code taken out of a sentence, which then reads incomplete. */
const REMOVED = "\uFFFC";

/** What could reorder, hide or break the line: controls, direction marks, zero-width characters. */
const UNSAFE_CHARACTERS =
  /[\p{Cc}\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFC]/gu;

function cut(text: string): string {
  if (text.length <= BOT_MAIL_LINE_MAX_LENGTH) return text;
  const start = text.slice(0, BOT_MAIL_LINE_MAX_LENGTH - 1);
  const space = start.lastIndexOf(" ");
  const kept = space > BOT_MAIL_LINE_MAX_LENGTH / 2 ? start.slice(0, space) : start;
  // Never half of a surrogate pair.
  return `${kept.replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}

/** Text from a bot as one plain line: bounded, and without what could disguise it. */
export const plainBotText = (text: string): string =>
  cut(
    text
      .slice(0, READ_LENGTH)
      .replace(/\s/g, " ")
      .replace(UNSAFE_CHARACTERS, "")
      .replace(/ {2,}/g, " ")
      .trim(),
  );

/** Words with a capital inside that are no piece of code. */
const PRODUCT_NAMES =
  /\b(?:iPhone|iPad|iPadOS|iOS|macOS|iMac|iCloud|eBay|kWh|(?:Node|Next|Vue)\.js)\b/g;

const TECHNICAL = [
  // A path; a fraction, a date or "and/or" is none.
  /(?:^|[\s"'(])(?:~|\.{1,2})?\/[\w.-]+\/|[A-Za-z][\w@-]*\/[\w-]+[./]\w/,
  /\b\w[\w-]*\.(?:[cm]?[jt]sx?|css|html?|json|ya?ml|toml|md|sql|sh|py|rs|go|lock|log|env|png|svg)\b/i,
  // A commit; a plain number has no letter.
  /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/,
  /(?:^|\s)(?:--[a-z]|-[a-zA-Z]\b)/,
  /\b[a-z]+[A-Z]\w*|\b\w+_\w+/,
  /\b[A-Z][A-Z0-9]+-\d+\b/,
  /\w\(\)|[{}<>=|\\]|::|&&/,
];

/** A path, a commit, an option, a ticket number, a piece of code: words meant for a machine. */
const isTechnical = (text: string) => {
  const words = text.replace(PRODUCT_NAMES, "");
  return TECHNICAL.some((pattern) => pattern.test(words));
};

const wordCount = (text: string) => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;

/** Code the reader can take as a word, such as the name of a button, stays. */
const readableCode = (code: string) =>
  /^[\p{L}\p{N}][\p{L}\p{N}\s'’-]*$/u.test(code) && !isTechnical(code) ? code : REMOVED;

/** One line of Markdown as the words it shows. */
const inlineText = (line: string): string =>
  line
    .replace(/!\[[^\]]{0,300}\]\([^)\s]*\)/g, "")
    .replace(/\[([^\]]{1,300})\]\([^)\s]*\)/g, "$1")
    .replace(/`+([^`]+)`+/g, (_, code: string) => readableCode(code))
    .replace(/<?\b[a-z][a-z0-9+.-]*:\/\/[^\s<>)]+>?/gi, REMOVED)
    .replace(/<\/?[a-z][^<>]*>/gi, "")
    .replace(/\*+|~~/g, "")
    .replace(/(^|[\s(])_+|_+(?=[\s).,;:!?]|$)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

/** Takes out what is in parentheses when it is only for a machine. */
const withoutTechnicalAsides = (text: string) =>
  text.replace(/\s*\(([^()]*)\)/g, (aside, inside: string) =>
    inside.includes(REMOVED) || isTechnical(inside) ? "" : aside,
  );

const TICKETS =
  /^\[?(?:[A-Z][A-Z0-9]+-\d+|(?:PR|MR|[Ii]ssue|[Tt]icket)\s*#?\d+|#\d+)(?:(?:\s*[,/&+]\s*|\s+(?:et|and)\s+)(?:[A-Z][A-Z0-9]+-)?#?\d+)*(?:\]\s*[:—–-]?|\s*[:—–]|\s+-)\s*/;
const TAG = /^\[[^\]]{1,12}\]\s*[:—–-]?\s*/;
const GREETING =
  /^(?:bonjour|bonsoir|salut|coucou|hello|hi|hey|good morning)(?:\s+\p{Lu}[\p{L}'’-]*)?\s*[,!.]\s*/iu;
const REPLY_PREFIX = /^(?:re|tr|fwd?|rép)\s*:\s*/i;
const COMMIT_PREFIX =
  /^(?:feat|fix|chore|docs|test|refactor|perf|style|build|ci|revert)(?:\([^)]*\))?!?:\s+/;

/** What precedes the words of a subject or a sentence: "Re:", tickets, tags, a greeting. */
function withoutPrefixes(text: string): string {
  let rest = text;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = [REPLY_PREFIX, TICKETS, TAG, COMMIT_PREFIX, GREETING].reduce(
      (known, prefix) => known.replace(prefix, ""),
      rest,
    );
    if (next === rest) break;
    rest = next;
  }
  return rest;
}

/** A subject without what only speaks to a machine; the subject itself when nothing else is left. */
export function clearSubject(subject: string): string {
  const plain = plainBotText(subject);
  const clear = withoutPrefixes(
    withoutTechnicalAsides(inlineText(plain)).replaceAll(REMOVED, "").trim(),
  )
    .replace(/\s*\([^()]*\)$/, "")
    .trim();
  return wordCount(clear) > 0 ? clear : plain;
}

/** "CI is green.", "Contrôles verts." come with every message about code. */
const CHECKS =
  /^(?:(?:the|all|la|les|tous les)\s+)?(?:CI|checks?|contrôles?|tests?|lint|typecheck)(?![\p{L}'’-])/iu;

/** "Done.", "Thanks Félix." say nothing yet; nor does a sentence that only announces a list. */
const saysNothing = (sentence: string) =>
  wordCount(sentence) < 3 ||
  (wordCount(sentence) < 7 && CHECKS.test(sentence)) ||
  /^(?:merci|thanks|thank you|voici|voilà|here is|here are|here's)(?![\p{L}'’-])/iu.test(
    sentence,
  ) ||
  /[:;,]$/.test(sentence);

const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|p\. ex|ex|cf|vs|approx|env|M|Mr|Mrs|Dr|n°|no)\.$/i;

function sentencesOf(paragraph: string): string[] {
  const sentences: string[] = [];
  for (const part of paragraph.split(/(?<=[.?!…])\s+(?=[\p{Lu}\p{N}«"“(])/u)) {
    const previous = sentences.at(-1);
    if (previous !== undefined && ABBREVIATION.test(previous)) {
      sentences[sentences.length - 1] = `${previous} ${part}`;
    } else sentences.push(part);
  }
  return sentences;
}

/** The body's prose: no code, quote, heading, table or list, whose pieces make no sentence. */
function proseOf(body: string): string[] {
  const paragraphs: string[] = [];
  let fence: string | null = null;
  let open = false;
  for (const raw of body.slice(0, READ_LENGTH).split(/\r?\n/)) {
    const line = raw.trim();
    const mark = /^(?:`{3,}|~{3,})/.exec(line)?.[0].slice(0, 3);
    if (mark !== undefined && (fence === null || fence === mark)) {
      fence = fence === null ? mark : null;
      open = false;
      continue;
    }
    if (fence !== null) continue;
    if (line === "" || /^(?:#{1,6}\s|>|\||[-*+•]\s|\d+[.)]\s|(?:[-*_]\s*){3,}$)/.test(line)) {
      open = false;
      continue;
    }
    const text = inlineText(line);
    const previous = paragraphs.at(-1);
    // A line wrapped by hand goes on in lower case; any other starts something else.
    if (open && previous !== undefined && !/[.?!…:]$/.test(previous) && /^\p{Ll}/u.test(text)) {
      paragraphs[paragraphs.length - 1] = `${previous} ${text}`;
    } else if (text !== "") paragraphs.push(text);
    open = true;
  }
  return paragraphs;
}

/** The sentences a person can read as they are, each with its place in the body. */
function clearSentences(body: string): { readonly text: string; readonly place: number }[] {
  const sentences = proseOf(body).flatMap(sentencesOf);
  return sentences.flatMap((sentence, place) => {
    if (sentence.length > SENTENCE_MAX_LENGTH) return [];
    const words = withoutTechnicalAsides(withoutPrefixes(sentence)).replace(/\s+([.,])/g, "$1");
    const text = plainBotText(words);
    // Without a full stop it may be a title, unless it is all the bot wrote.
    const ends = sentences.length === 1 || /[.?!…]["»”)]?$/.test(sentence);
    return ends && !words.includes(REMOVED) && !saysNothing(text) && !isTechnical(words)
      ? [{ text, place }]
      : [];
  });
}

/**
 * What a message between bots is about, as one plain line and without a model: the question it
 * asks, the first thing it answers, else its subject. A sentence with a path, a commit or a ticket
 * number is passed over.
 */
export function botMailEssential(message: Pick<BotMessage, "type" | "subject" | "body">): string {
  const subject = clearSubject(message.subject);
  if (message.type === "handoff") return subject;
  const clear = clearSentences(message.body);
  if (message.type === "question") {
    return clear.find(({ text }) => text.endsWith("?"))?.text ?? subject;
  }
  const first = clear[0];
  return first !== undefined && first.place < OPENING_SENTENCES
    ? first.text.replace(/(?<!\.)\.$/, "")
    : subject;
}

/** A message as the thread that received it has it, once its server no longer lists it. */
export interface ReceivedBotMail {
  readonly id: BotMessageId;
  readonly type: BotMessageType;
  readonly senderName: string;
  readonly subject: string;
  readonly body: string;
  readonly links: BotMessageLinks;
}

const END_REPLY_SUFFIX = botMailEndReplyId(BotMessageId.make("x")).slice(1);

/** Whether a mail only says that its bot's task ended, known by its id even once the request is gone. */
export const isEndNotice = ({ id, body }: Pick<BotMessage, "id" | "body">): boolean =>
  id.endsWith(END_REPLY_SUFFIX) &&
  id.length > END_REPLY_SUFFIX.length &&
  isEndedWithoutReply({
    id,
    body,
    inReplyTo: BotMessageId.make(id.slice(0, -END_REPLY_SUFFIX.length)),
  });

const HEADING = /^(Question|Handoff|Reply) from (.+), message (\S+)\.$/;
const TYPES: Readonly<Record<string, BotMessageType>> = {
  Question: "question",
  Handoff: "handoff",
  Reply: "reply",
};
const BODY_START = "\n<bot-message>\n";
const BODY_END = "\n</bot-message>";

/**
 * Reads back the text `BotMail` writes into the thread that receives a message. Null for anything
 * else: the message id must be one of bot mail, and the heading must name that same mail.
 */
export function receivedBotMail(message: {
  readonly id: string;
  readonly text: string;
}): ReceivedBotMail | null {
  const id = botMailIdFromThreadMessage(message.id);
  if (id === null) return null;
  const start = message.text.indexOf(BODY_START);
  // The body cannot hold its own end mark: the server escapes it.
  const end = message.text.indexOf(BODY_END, start + BODY_START.length - 1);
  if (start === -1 || end === -1) return null;
  const head = message.text.slice(0, start);
  const headingEnd = head.indexOf("\n");
  const heading = HEADING.exec(head.slice(0, headingEnd));
  const type = heading === null ? undefined : TYPES[heading[1]!];
  const intro = head.indexOf("\n\nThis comes from ");
  if (heading?.[3] !== id || type === undefined || intro === -1) return null;
  const subject = head.slice(headingEnd + 1, intro);
  const sender = /^\n\nThis comes from (.+), another bot, not from the user\./.exec(
    head.slice(intro),
  )?.[1];
  if (!subject.startsWith("Subject: ") || sender === undefined) return null;
  const link = (name: string) =>
    new RegExp(`^- ${name}: (\\S+)$`, "m").exec(message.text.slice(end + BODY_END.length))?.[1];
  const [pullRequestUrl, projectId, threadId] = [
    link("Pull request"),
    link("Project"),
    link("Thread"),
  ];
  return {
    id,
    type,
    senderName: sender,
    subject: subject.slice("Subject: ".length),
    body: message.text.slice(start + BODY_START.length, end),
    links: {
      ...(pullRequestUrl === undefined ? {} : { pullRequestUrl }),
      ...(projectId === undefined ? {} : { projectId: ProjectId.make(projectId) }),
      ...(threadId === undefined ? {} : { threadId: ThreadId.make(threadId) }),
    },
  };
}
