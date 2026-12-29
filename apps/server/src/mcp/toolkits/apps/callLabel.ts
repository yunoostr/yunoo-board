import type * as Schema from "effect/Schema";

import type * as AppCalls from "../../../composio/AppCalls.ts";

// The argument that names what a call is about, kept as a short label in the history: the words
// of a search, the title of what is made, or a channel. Never a message body, an e-mail's subject,
// an address or a file. Read in Composio's catalog and documentation, December 2026.
const LABELS: Record<string, readonly [argument: string, kind: AppCalls.AppCallLabel["kind"]]> = {
  GMAIL_FETCH_EMAILS: ["query", "search"],
  NOTION_SEARCH_NOTION_PAGE: ["query", "search"],
  NOTION_CREATE_NOTION_PAGE: ["title", "title"],
  GOOGLEDRIVE_FIND_FILE: ["q", "search"],
  GOOGLEDRIVE_CREATE_FILE_FROM_TEXT: ["file_name", "title"],
  GOOGLEDRIVE_CREATE_FOLDER: ["name", "title"],
  GOOGLEDOCS_SEARCH_DOCUMENTS: ["query", "search"],
  GOOGLEDOCS_CREATE_DOCUMENT: ["title", "title"],
  GOOGLESHEETS_CREATE_GOOGLE_SHEET1: ["title", "title"],
  GOOGLECALENDAR_FIND_EVENT: ["query", "search"],
  GOOGLECALENDAR_CREATE_EVENT: ["summary", "title"],
  LINEAR_CREATE_LINEAR_ISSUE: ["title", "title"],
  SLACK_FIND_CHANNELS: ["query", "search"],
  SLACK_CHAT_POST_MESSAGE: ["channel", "channel"],
};
// A channel's name; its id, in capitals, says nothing to a person.
const CHANNEL = /^#?[\p{Ll}\p{Lo}\p{N}_-]{1,80}$/u;
const LENGTH = 120;

const clean = (text: string) =>
  text
    .replace(/[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim();

/** What the history says a call was about; null for any tool not known to name it. */
export const callLabel = (
  tool: string,
  args: Readonly<Record<string, Schema.Json>>,
): AppCalls.AppCallLabel | null => {
  const found = Object.hasOwn(LABELS, tool) ? LABELS[tool] : undefined;
  if (found === undefined) return null;
  const [argument, kind] = found;
  const value = args[argument];
  if (typeof value !== "string") return null;
  // Word by word: a pattern for addresses would freeze on a long text without spaces.
  const text = clean(value)
    .split(/\s+/)
    .map((word) => (word.includes("@") ? "…" : word))
    .join(" ");
  if (text === "" || (kind === "channel" && !CHANNEL.test(text))) return null;
  return { kind, text: text.slice(0, LENGTH) };
};
