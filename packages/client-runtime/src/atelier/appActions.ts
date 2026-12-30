import type { AppAction } from "@yunoo/contracts";

/** What a read action looks at, in the order its name is searched: the most precise first. */
const READS = {
  attachments: ["ATTACHMENT"],
  drafts: ["DRAFT"],
  labels: ["LABEL", "TAG"],
  comments: ["COMMENT"],
  events: ["EVENT", "CALENDAR", "MEETING"],
  channels: ["CHANNEL"],
  messages: ["EMAIL", "MESSAGE", "THREAD", "MAIL", "CONVERSATION", "CHAT", "INBOX"],
  contacts: ["CONTACT", "PEOPLE", "PERSON"],
  customers: ["COMPANY", "COMPANIE", "DEAL", "CUSTOMER", "LEAD", "OPPORTUNITY", "OPPORTUNITIE"],
  tasks: ["ISSUE", "TASK", "TICKET"],
  projects: ["PROJECT", "BOARD", "SPRINT"],
  payments: ["INVOICE", "PAYMENT", "CHARGE", "SUBSCRIPTION", "ORDER"],
  code: ["REPOSITORY", "REPOSITORIE", "REPO", "PULL", "COMMIT", "BRANCH", "BRANCHE"],
  files: ["FILE", "FOLDER", "DRIVE"],
  pages: ["PAGE", "DOCUMENT", "DOC", "BLOCK", "NOTE"],
  tables: ["TABLE", "RECORD", "ROW", "SHEET", "SPREADSHEET", "DATABASE", "BASE", "CELL"],
  members: ["USER", "MEMBER", "TEAM"],
  reports: ["ANALYTIC", "REPORT", "METRIC", "STAT", "INSIGHT"],
} as const;
export type ReadAbility = keyof typeof READS;

/** What a write action does; one that does two things counts for both. In the order shown. */
const WRITES = {
  draft: ["DRAFT"],
  send: ["SEND", "REPLY", "FORWARD", "PUBLISH", "POST"],
  create: ["CREATE", "ADD", "INSERT", "UPLOAD", "COPY", "DUPLICATE", "IMPORT", "APPEND"],
  change: ["UPDATE", "EDIT", "MODIFY", "PATCH", "SET", "RENAME", "REPLACE", "UPSERT"],
  organize: ["LABEL", "TAG", "ARCHIVE", "UNARCHIVE", "MOVE", "MARK", "STAR", "PIN"],
  share: ["SHARE", "INVITE", "PERMISSION"],
  delete: ["DELETE", "REMOVE", "TRASH", "CLEAR", "PURGE", "ERASE", "DESTROY"],
} as const;
export type WriteAbility = keyof typeof WRITES;

const READ_IDS = Object.keys(READS) as ReadonlyArray<ReadAbility>;
const WRITE_IDS = Object.keys(WRITES) as ReadonlyArray<WriteAbility>;
const READS_SHOWN = 6;

export interface Abilities<Id extends string> {
  readonly shown: ReadonlyArray<Id>;
  /** The actions none of `shown` tells about. */
  readonly others: number;
}

/** The words of an action's name, each in the singular, without its app's. */
const wordsOf = (action: AppAction, app: string): ReadonlySet<string> => {
  const prefix = `${app.toUpperCase()}_`;
  const name = action.name.startsWith(prefix) ? action.name.slice(prefix.length) : action.name;
  return new Set(name.split("_").flatMap((word) => [word, word.replace(/S$/, "")]));
};
const holds = (words: ReadonlySet<string>, any: ReadonlyArray<string>) =>
  any.some((word) => words.has(word));

/** What the reading actions look at, what most of them do first. */
export function readAbilities(
  actions: ReadonlyArray<AppAction>,
  app: string,
): Abilities<ReadAbility> {
  const counts = new Map<ReadAbility, number>();
  for (const action of actions) {
    const words = wordsOf(action, app);
    const id = READ_IDS.find((each) => holds(words, READS[each]));
    if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const shown = [...counts].sort((a, b) => b[1] - a[1]).slice(0, READS_SHOWN);
  return {
    shown: shown.map(([id]) => id),
    others: actions.length - shown.reduce((total, [, count]) => total + count, 0),
  };
}

const writesOf = (words: ReadonlySet<string>): ReadonlyArray<WriteAbility> => {
  const all = WRITE_IDS.filter((id) => holds(words, WRITES[id]));
  // The verb around a draft or a label is about it: "create a draft", "remove a label".
  if (all.includes("draft")) {
    const more = all.filter((id) => id === "send" || id === "delete");
    return more.length > 0 ? more : ["draft"];
  }
  if (words.has("LABEL") || words.has("TAG")) {
    return words.has("DELETE") ? ["delete"] : ["organize"];
  }
  return all;
};

/** What the writing actions do. */
export function writeAbilities(
  actions: ReadonlyArray<AppAction>,
  app: string,
): Abilities<WriteAbility> {
  const found = new Set<WriteAbility>();
  let others = 0;
  for (const action of actions) {
    const does = writesOf(wordsOf(action, app));
    if (does.length === 0) others++;
    for (const id of does) found.add(id);
  }
  return { shown: WRITE_IDS.filter((id) => found.has(id)), others };
}
