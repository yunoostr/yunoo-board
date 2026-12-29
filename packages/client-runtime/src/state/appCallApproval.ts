import type { AppCallApproval, BotId } from "@yunoo/contracts";
import { mFallback, msg } from "gt-i18n";
import type { M, Msg } from "gt-i18n";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";

import {
  appCallName,
  type AppCallPart,
  type AppCallTextMode,
  appCallTextParts,
  appCallTextStart,
} from "./appCallText.ts";

export { type AppCallPart, appCallIsolated, appCallPlainText } from "./appCallText.ts";

export interface AppCallText {
  /** The whole text. */
  readonly parts: ReadonlyArray<AppCallPart>;
  /** Its beginning, for a text too long to show at once. Null when the card shows it whole. */
  readonly start: ReadonlyArray<AppCallPart> | null;
  /** Characters after `start`. */
  readonly hidden: number;
  /** Holds a letter that may pass for another. */
  readonly lookAlike: boolean;
  /** Code, for the fixed-width font. */
  readonly code: boolean;
  /** The day, and the time when it has one, for a value that is only that: epoch ms, read in UTC. */
  readonly date: { readonly at: number; readonly time: boolean } | null;
}

export interface AppCallField {
  readonly label: string;
  /** An address: a letter that passes for another may lead to someone else. */
  readonly address: boolean;
  readonly text: AppCallText;
}

export interface AppCallCard {
  readonly title: string;
  readonly where: string;
  /** The app's exact name for the tool, for a tool the card has no words for. Its fields are the app's too. */
  readonly tool: string | null;
  /** The bots that asked for it, nearest first, each with its sentences. */
  readonly askers: ReadonlyArray<{ readonly id: BotId; readonly said: ReadonlyArray<string> }>;
  /** What Yunoo cannot show, and the person should look at. */
  readonly warnings: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<AppCallField>;
  readonly texts: ReadonlyArray<AppCallField>;
  /** What the card has no words for, by the app's own names. Never left out. */
  readonly more: ReadonlyArray<AppCallField>;
  /** Names what was not filled in, a sentence each. */
  readonly empty: ReadonlyArray<string>;
  readonly allow: string;
  readonly refuse: string;
  readonly once: string;
}

const LONG_ROW = { characters: 300, lines: 6 };
const LONG_TEXT = { characters: 1500, lines: 20 };

type Json = Schema.Json;
const isList = (value: Json): value is Schema.JsonArray => Array.isArray(value);
const isScalar = (value: Json) => value === null || typeof value !== "object";
const isBlank = (value: Json | undefined) => value === undefined || value === null || value === "";

/** JSON on one line, with a space after each comma and colon. */
const inlineJson = (value: Json): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (isList(value)) return `[${value.map(inlineJson).join(", ")}]`;
  return `{${Object.entries(value)
    .map(([name, item]) => `${JSON.stringify(name)}: ${inlineJson(item)}`)
    .join(", ")}}`;
};

const DATE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2}))?)?$/;

/** A day, or a day and a time with no zone, as that same reading in UTC. */
const dateOf = (text: string): AppCallText["date"] => {
  const match = DATE.exec(text);
  if (match === null) return null;
  const [, day, clock, seconds = "00"] = match;
  const iso = `${day}T${clock ?? "00:00"}:${seconds}.000Z`;
  const at = Option.getOrUndefined(DateTime.make(iso));
  // A day that does not exist would read as another one.
  return at !== undefined && DateTime.formatIso(at) === iso
    ? { at: DateTime.toEpochMillis(at), time: clock !== undefined }
    : null;
};

const textOf = (
  text: string,
  mode: AppCallTextMode,
  limit: typeof LONG_ROW,
  resolve: M,
  more?: { readonly code?: boolean; readonly date?: AppCallText["date"] },
): AppCallText => {
  const { parts, lookAlike } = appCallTextParts(text, mode, resolve);
  const start = appCallTextStart(parts, limit);
  return {
    parts,
    start: start?.parts ?? null,
    hidden: start?.hidden ?? 0,
    lookAlike,
    code: more?.code ?? false,
    date: more?.date ?? null,
  };
};

/** Texts one under the other, each unable to pass for two. */
const linesOf = (items: ReadonlyArray<string>, mode: AppCallTextMode, resolve: M): AppCallText => {
  const read = items.map((item) => appCallTextParts(item, mode, resolve));
  const parts = read.flatMap((item, index) =>
    index === 0 ? item.parts : [{ text: "\n", size: 1 }, ...item.parts],
  );
  const start = appCallTextStart(parts, LONG_ROW);
  return {
    parts,
    start: start?.parts ?? null,
    hidden: start?.hidden ?? 0,
    lookAlike: read.some(({ lookAlike }) => lookAlike),
    code: false,
    date: null,
  };
};

const parsesAsJson = (text: string) => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

/** A value as it was sent: a text goes between quotes when it would pass for something else. */
const scalarText = (value: Json) =>
  typeof value === "string" && value.trim() === value && value !== "" && !parsesAsJson(value)
    ? value
    : inlineJson(value);

/** A text for one of the card's own rows. */
const shownText = (value: string) => (value.trim() === "" ? JSON.stringify(value) : value);

type RoleKind = "address" | "line" | "file" | "date" | "text";

/** A field the card has a word for, by the names Composio's tools give it. */
interface Role {
  readonly label: string | Msg;
  /** Its name in the list of what is empty; without one, its absence is not told. */
  readonly empty?: string | Msg;
  readonly names: ReadonlyArray<string>;
  readonly kind: RoleKind;
}

const isText = (value: Json): value is string => typeof value === "string";
const fileName = (value: Json) =>
  value !== null && typeof value === "object" && !isList(value) && isText(value["name"] ?? null)
    ? String(value["name"])
    : null;

/** What a role shows of a value, or null when the value is not what the role expects. */
const roleText = (kind: RoleKind, value: Json, resolve: M): AppCallText | null => {
  if (kind === "text") {
    return isText(value)
      ? textOf(shownText(value), "prose", LONG_TEXT, resolve)
      : textOf(JSON.stringify(value, null, 2), "prose", LONG_TEXT, resolve, { code: true });
  }
  if (kind === "file") {
    const names = (isList(value) ? value : [value]).map((item) =>
      isText(item) ? item : fileName(item),
    );
    return names.length > 0 && names.every((name) => name !== null)
      ? linesOf(names.map(shownText), "line", resolve)
      : null;
  }
  const mode = kind === "address" ? "address" : "line";
  if (isText(value)) {
    return textOf(shownText(value), mode, LONG_ROW, resolve, {
      date: kind === "date" ? dateOf(value) : null,
    });
  }
  if (kind === "address" && isList(value) && value.length > 0 && value.every(isText)) {
    return linesOf(value.map(shownText), mode, resolve);
  }
  return null;
};

interface Presentation {
  readonly title: (bot: string) => string | Msg;
  readonly roles: ReadonlyArray<Role>;
  /** What the call names without holding it. */
  readonly warning?: (app: string) => string | Msg;
  /** Writes something new, so an empty field is one left out rather than one erased. */
  readonly creates?: true;
  readonly sends?: "email" | "message";
}

const FROM: Role = { label: msg("From"), names: ["from_email"], kind: "address" };
const TO: Role = {
  label: msg({ context: "the recipients of an email" })`To`,
  empty: msg({ context: "the recipients of an email" })`To`,
  names: ["recipient_email", "to", "extra_recipients", "recipients", "to_recipients", "to_email"],
  kind: "address",
};
const CC: Role = {
  label: msg("Cc"),
  empty: msg("Cc"),
  names: ["cc", "cc_recipients", "cc_emails"],
  kind: "address",
};
const BCC: Role = {
  label: msg("Bcc"),
  empty: msg("Bcc"),
  names: ["bcc", "bcc_recipients", "bcc_emails"],
  kind: "address",
};
const SUBJECT: Role = {
  label: msg({ context: "the subject line of an email" })`Subject`,
  empty: msg({ context: "the subject line of an email, in a list" })`subject`,
  names: ["subject"],
  kind: "line",
};
const ATTACHMENT: Role = {
  label: msg("Attachment"),
  empty: msg({ context: "a file joined to an email, in a list" })`attachment`,
  names: ["attachment", "attachments"],
  kind: "file",
};
const MESSAGE: Role = {
  label: msg({ context: "the text of an email or a chat message" })`Message`,
  empty: msg({ context: "the text of an email or a chat message, in a list" })`message`,
  names: ["body", "message_body"],
  kind: "text",
};
const EMAIL = [FROM, TO, CC, BCC, SUBJECT, ATTACHMENT, MESSAGE];
// Who a reply goes to when no one is named is the conversation's: it is not empty.
const REPLY = EMAIL.map((role) =>
  role === TO || role === SUBJECT
    ? { label: role.label, names: role.names, kind: role.kind }
    : role,
);

const EVENT: ReadonlyArray<Role> = [
  {
    label: msg({ context: "the name of a calendar event" })`Title`,
    empty: msg({ context: "the name of a calendar event, in a list" })`title`,
    names: ["summary", "subject"],
    kind: "line",
  },
  {
    label: msg({ context: "when a calendar event starts" })`Start`,
    names: ["start_datetime", "start_date", "start_time"],
    kind: "date",
  },
  {
    label: msg({ context: "when a calendar event ends" })`End`,
    names: ["end_datetime", "end_date", "end_time"],
    kind: "date",
  },
  { label: msg("Time zone"), names: ["timezone", "time_zone"], kind: "line" },
  {
    label: msg({ context: "where a calendar event takes place" })`Place`,
    empty: msg({ context: "where a calendar event takes place, in a list" })`place`,
    names: ["location"],
    kind: "line",
  },
  {
    label: msg({ context: "the people invited to a calendar event" })`Guests`,
    empty: msg({ context: "the people invited to a calendar event, in a list" })`guests`,
    names: ["attendees"],
    kind: "address",
  },
  { label: msg("Calendar"), names: ["calendar_id"], kind: "line" },
  { label: msg("Description"), names: ["description", "body"], kind: "text" },
];
const SLACK: ReadonlyArray<Role> = [
  {
    label: msg({ context: "a chat channel" })`Channel`,
    names: ["channel", "channel_id"],
    kind: "line",
  },
  { ...MESSAGE, names: ["text", "markdown_text"] },
];
const PAGE_CONTENT: Role = {
  label: msg({ context: "what a page holds" })`Content`,
  empty: msg({ context: "what a page holds, in a list" })`content`,
  names: ["markdown", "content", "content_block", "content_blocks", "children"],
  kind: "text",
};

const sendEmail: Presentation = {
  title: (bot) => msg`${{ bot }} wants to send an email`,
  roles: EMAIL,
  creates: true,
  sends: "email",
};
const draftEmail: Presentation = {
  title: (bot) => msg`${{ bot }} wants to write an email draft`,
  roles: EMAIL,
  creates: true,
};
const sendDraft: Presentation = {
  title: (bot) => msg`${{ bot }} wants to send an email draft`,
  roles: [],
  sends: "email",
  warning: (app) =>
    msg`Yunoo cannot show what this draft says, nor who it goes to. Read it in ${{ app }} before you answer.`,
};
const createEvent: Presentation = {
  title: (bot) => msg`${{ bot }} wants to add a calendar event`,
  roles: EVENT,
  creates: true,
};
const unknownEvent = (app: string) =>
  msg`Yunoo cannot show which event this is. Look at it in ${{ app }} before you answer.`;
const sendMessage: Presentation = {
  title: (bot) => msg`${{ bot }} wants to send a message`,
  roles: SLACK,
  creates: true,
  sends: "message",
};
const unknownPage = (app: string) =>
  msg`Yunoo cannot show which page this is. Look at it in ${{ app }} before you answer.`;
const addToPage: Presentation = {
  title: (bot) => msg`${{ bot }} wants to add to a page`,
  roles: [PAGE_CONTENT],
  creates: true,
  warning: unknownPage,
};

// The tools the card has words for, each by its exact name: the title must be true of it. Any
// other one, and any argument these do not name, shows by the app's own names.
const PRESENTATIONS = new Map<string, Presentation>([
  ["GMAIL_SEND_EMAIL", sendEmail],
  ["OUTLOOK_SEND_EMAIL", sendEmail],
  ["GMAIL_CREATE_EMAIL_DRAFT", draftEmail],
  ["OUTLOOK_CREATE_DRAFT", draftEmail],
  ["GMAIL_SEND_DRAFT", sendDraft],
  ["OUTLOOK_SEND_DRAFT", sendDraft],
  [
    "GMAIL_REPLY_TO_THREAD",
    {
      title: (bot) => msg`${{ bot }} wants to reply to an email`,
      roles: REPLY,
      creates: true,
      sends: "email",
      warning: (app) =>
        msg`Yunoo cannot show the conversation this replies to, nor everyone in it. Look at it in ${{ app }} before you answer.`,
    },
  ],
  [
    "GMAIL_FORWARD_MESSAGE",
    {
      title: (bot) => msg`${{ bot }} wants to forward an email`,
      roles: [TO, CC, BCC, { ...MESSAGE, names: ["additional_text"] }],
      creates: true,
      sends: "email",
      warning: (app) =>
        msg`Yunoo cannot show the email that is forwarded. Read it in ${{ app }} before you answer.`,
    },
  ],
  ["GOOGLECALENDAR_CREATE_EVENT", createEvent],
  ["OUTLOOK_CALENDAR_CREATE_EVENT", createEvent],
  [
    "GOOGLECALENDAR_PATCH_EVENT",
    {
      title: (bot) => msg`${{ bot }} wants to change a calendar event`,
      roles: EVENT,
      warning: unknownEvent,
    },
  ],
  [
    "GOOGLECALENDAR_UPDATE_EVENT",
    {
      title: (bot) => msg`${{ bot }} wants to replace a calendar event`,
      roles: EVENT,
      warning: (app) =>
        msg`Yunoo cannot show which event this is, and what this card does not list may be erased from it. Look at it in ${{ app }} before you answer.`,
    },
  ],
  [
    "GOOGLECALENDAR_DELETE_EVENT",
    {
      title: (bot) => msg`${{ bot }} wants to delete a calendar event`,
      roles: [],
      warning: unknownEvent,
    },
  ],
  ["SLACK_SEND_MESSAGE", sendMessage],
  ["SLACK_CHAT_POST_MESSAGE", sendMessage],
  ["SLACK_SENDS_A_MESSAGE_TO_A_SLACK_CHANNEL", sendMessage],
  [
    "SLACK_DELETES_A_MESSAGE_FROM_A_CHAT",
    {
      title: (bot) => msg`${{ bot }} wants to delete a message`,
      roles: SLACK.slice(0, 1),
      warning: (app) =>
        msg`Yunoo cannot show which message this is. Look at it in ${{ app }} before you answer.`,
    },
  ],
  [
    "NOTION_CREATE_NOTION_PAGE",
    {
      title: (bot) => msg`${{ bot }} wants to create a page`,
      roles: [
        {
          label: msg({ context: "the name of a page" })`Title`,
          empty: msg({ context: "the name of a page, in a list" })`title`,
          names: ["title"],
          kind: "line",
        },
        PAGE_CONTENT,
      ],
      creates: true,
    },
  ],
  ["NOTION_ADD_PAGE_CONTENT", addToPage],
  ["NOTION_ADD_MULTIPLE_PAGE_CONTENT", addToPage],
  [
    "NOTION_CREATE_COMMENT",
    {
      title: (bot) => msg`${{ bot }} wants to post a comment`,
      roles: [
        {
          label: msg({ context: "noun, the text of a comment on a page" })`Comment`,
          names: ["comment"],
          kind: "text",
        },
      ],
      creates: true,
      warning: unknownPage,
    },
  ],
]);

/** A field by the name the app gives it, quoted when it is not a plain name. */
const ownName = (name: string, resolve: M) =>
  /^[A-Za-z0-9_.-]+$/.test(name)
    ? name
    : appCallTextParts(JSON.stringify(name), "line", resolve)
        .parts.map(({ text }) => text)
        .join("");

/** The names of present but blank fields, told apart: a null is not an empty text. */
const blankName = (name: string, value: Json, resolve: M) =>
  value === null ? `${ownName(name, resolve)} (null)` : ownName(name, resolve);

type Entry = readonly [name: string, value: Json];

const moreField = ([name, value]: Entry, resolve: M): AppCallField => ({
  label: ownName(name, resolve),
  address: false,
  text: textOf(scalarText(value), "line", LONG_ROW, resolve, { code: true }),
});

/** Every field by the app's own names: the short ones in rows, the long ones and the nested ones in full. */
function ownFields(entries: ReadonlyArray<Entry>, resolve: M) {
  const rows: AppCallField[] = [];
  const texts: AppCallField[] = [];
  for (const [name, value] of entries) {
    const label = ownName(name, resolve);
    const row = (text: AppCallText) => rows.push({ label, address: false, text });
    if (isText(value) && (value.includes("\n") || value.length > LONG_ROW.characters)) {
      const text = textOf(shownText(value), "prose", LONG_TEXT, resolve);
      texts.push({ label, address: false, text });
    } else if (isList(value) && value.length === 0) {
      row(textOf(`[] ${resolve(msg("(empty list)"))}`, "line", LONG_ROW, resolve));
    } else if (isList(value) && value.every(isScalar)) {
      row(linesOf(value.map(scalarText), "line", resolve));
    } else if (isScalar(value)) {
      row(textOf(scalarText(value), "line", LONG_ROW, resolve));
    } else {
      const code = { code: true };
      const inline = inlineJson(value);
      if (inline.length <= 80) row(textOf(inline, "line", LONG_ROW, resolve, code));
      else {
        const text = textOf(JSON.stringify(value, null, 2), "prose", LONG_TEXT, resolve, code);
        texts.push({ label, address: false, text });
      }
    }
  }
  return { rows, texts };
}

function whereOf(call: AppCallApproval, email: boolean, resolve: M): string {
  const app = appCallName(call.app.name, resolve);
  const { label, number } = call.account;
  if (label === null) {
    return number === undefined ? app : resolve(msg`${{ app }}, account ${{ number }}`);
  }
  // Whole: two accounts may differ by their last letters only.
  const account = appCallName(label, resolve, Infinity);
  if (number !== undefined) {
    return resolve(msg`${{ app }}, ${{ account }} account, number ${{ number }}`);
  }
  return email
    ? resolve(msg`${{ app }}, from ${{ account }}`)
    : resolve(msg`${{ app }}, ${{ account }} account`);
}

/** What the person reads before a bot's call to an app goes: every argument is somewhere on it. */
export function appCallCard(call: AppCallApproval, resolve: M = mFallback): AppCallCard {
  const known = PRESENTATIONS.get(call.tool.name);
  const bot = appCallName(call.bot.name, resolve);
  const app = appCallName(call.app.name, resolve);
  const entries: ReadonlyArray<Entry> = Object.entries(call.arguments);
  const email = known?.roles.includes(BCC) === true || known === sendDraft;

  const askers = call.askers.map(({ id, name, allowed }) => {
    const asker = appCallName(name, resolve);
    return {
      id,
      said: [
        call.askers.length === 1
          ? resolve(msg`${{ asker }} asked ${{ bot }} for this.`)
          : resolve(msg`${{ asker }} is behind this request.`),
        ...(allowed
          ? []
          : [
              call.tool.kind === "write"
                ? resolve(msg`${{ asker }} may not write with this account.`)
                : resolve(msg`${{ asker }} may not read this account.`),
            ]),
      ],
    };
  });
  const common = { where: whereOf(call, email, resolve), askers };
  const warnings = call.account.unsure
    ? [resolve(msg`Yunoo cannot tell for certain which of your ${{ app }} accounts this uses.`)]
    : [];
  const words = {
    refuse: resolve(msg({ context: "verb, response to an approval request" })`Refuse`),
    allow:
      known?.sends === undefined
        ? resolve(msg({ context: "verb, response to an approval request" })`Allow`)
        : resolve(msg({ context: "verb, sends the email or message shown" })`Send`),
    once:
      known?.sends === "email"
        ? resolve(msg("For this email only."))
        : known?.sends === "message"
          ? resolve(msg("For this message only."))
          : resolve(msg("For this call only.")),
  };
  const sentEmpty = (names: ReadonlyArray<string>) =>
    names.length === 0 ? [] : [resolve(msg`Sent empty: ${{ names: names.join(", ") }}`)];
  const blank = entries.filter(([, value]) => isBlank(value));
  const filled = entries.filter(([, value]) => !isBlank(value));

  if (known === undefined) {
    const tool = appCallName(call.tool.title, resolve);
    return {
      ...common,
      ...words,
      title: resolve(msg`${{ bot }} wants to use “${{ tool }}”`),
      tool: ownName(call.tool.name, resolve),
      warnings,
      ...ownFields(filled, resolve),
      more: [],
      empty: sentEmpty(blank.map(([name, value]) => blankName(name, value, resolve))),
    };
  }

  const rows: AppCallField[] = [];
  const texts: AppCallField[] = [];
  const shown = new Set<string>();
  const leftEmpty: string[] = [];
  for (const role of known.roles) {
    const values = filled.filter(
      ([name, value]) =>
        role.names.includes(name) && !(known.creates && isList(value) && value.length === 0),
    );
    for (const [name, value] of values) {
      const text = roleText(role.kind, value, resolve);
      if (text === null) continue;
      (role.kind === "text" ? texts : rows).push({
        label: resolve(role.label),
        address: role.kind === "address",
        text,
      });
      // A file is more than its name.
      if (role.kind !== "file" || isText(value) || (isList(value) && value.every(isText))) {
        shown.add(name);
      }
    }
    if (values.length > 0 || !known.creates) continue;
    if (role.empty !== undefined) {
      leftEmpty.push(resolve(role.empty));
      for (const name of role.names) shown.add(name);
    }
  }
  return {
    ...common,
    ...words,
    title: resolve(known.title(bot)),
    tool: null,
    warnings: known.warning === undefined ? warnings : [...warnings, resolve(known.warning(app))],
    rows,
    texts,
    more: filled.filter(([name]) => !shown.has(name)).map((entry) => moreField(entry, resolve)),
    empty: [
      ...(leftEmpty.length === 0
        ? []
        : [resolve(msg`Left empty: ${{ names: leftEmpty.join(", ") }}`)]),
      ...sentEmpty(
        blank
          .filter(([name]) => !shown.has(name))
          .map(([name, value]) => blankName(name, value, resolve)),
      ),
    ],
  };
}
