import { heredocBodyEnd } from "../orchestration-v2/PullRequestSyncReactor.ts";

const READERS = ["cat", "head", "tail", "less", "more", "bat", "nl", "sed", "awk", "gawk"];
const EDITS_IN_PLACE = /^-(?:-in-place|[nErsuz]*i)/;
// Said before a command that runs all the same.
const LEADS = ["command", "env", "export", "rtk", "time"];
const ASSIGNS = /^([A-Za-z_]\w*)=([^]*)$/;
const VARIABLE = /\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})/g;
// A value only the shell can tell: a pattern, a list or what a command prints.
const WORKED_OUT = /[`*?[]|(?<!\$)\{/;
// What a script is made of: what separates, groups or redirects its commands, then its words. A
// backslash before a letter is kept, as in a Windows path. A comment and a line that goes on are
// neither.
const SHELL_TOKEN =
  /#[^\n]*|\\\r?\n|(&>>?|&&|\|\||[$<>]\(|[;|&\n()]|\d*[<>]+&?)|((?:"(?:\\.|[^"\\])*"|'[^']*'|\\[\s"'\\()]|\$\([^()]*\)|\$(?!\()|[^\s"';|&<>()$])+)/g;
const SHELL_QUOTED = /"((?:\\.|[^"\\])*)"|'([^']*)'|\\([\s"'\\()])/g;
const GROUPS = new Map([
  ["{", "}"],
  ["if", "fi"],
  ["for", "done"],
  ["while", "done"],
  ["until", "done"],
  ["case", "esac"],
]);
const BRANCHES = ["then", "do", "else", "elif"];
// From a root, a home or a variable: not from the folder the command runs in.
const ROOTED = /^(?:[\\/~$]|[A-Za-z]:)/;
// Bounds what a script can make, whatever its own length. Past one of them, a word stays as it was
// written, a folder stays the last one, and no more files or commands are kept.
const LONGEST_PATH = 4096;
const MOST_VALUES = 10_000;
const MOST_FILES = 1_000;
const MOST_COMMANDS = 200_000;
/** For all that its variables unfold to, and again for the folders it goes to. */
const MOST_TEXT = 1_000_000;

/** Goes along `path` from `folder`, without the `.` and `..`. */
const under = (folder: string, path: string) => {
  let at = folder;
  for (const part of path.split(/[\\/]/)) {
    if (part === "..") at = at.slice(0, Math.max(0, at.lastIndexOf("/")));
    else if (part !== "" && part !== ".") at += `/${part}`;
  }
  return at;
};
const fromRoot = (path: string) =>
  under(
    "",
    path
      .replace(/^\/?\$(?:HOME\b|\{HOME\})/, "~")
      .replace(/^\/?([A-Za-z]):?(?=[\\/])/, (_drive, letter: string) => `/${letter.toLowerCase()}`),
  );
/** `path` seen from a folder already located. */
const seenFrom = (folder: string, path: string) =>
  ROOTED.test(path) ? fromRoot(path) : under(folder, path);

/**
 * `path` seen from `folder`, without its `.` and `..`, its home, drive and separators written one
 * way on any system.
 */
export const located = (folder: string, path: string) => seenFrom(fromRoot(folder), path);

const unquoted = (word: string) =>
  word.replaceAll(
    SHELL_QUOTED,
    (_whole, double?: string, single?: string, escaped?: string) =>
      double?.replaceAll(/\\(["\\$`])/g, "$1") ?? single ?? escaped ?? "",
  );

/** A command, or a group of them such as `( … )` and `for … done`. */
interface Command {
  readonly words: Array<string>;
  /** What came before it: `&&`, `|`, a new line. */
  readonly after: string;
  readonly within: Group;
  branch?: string;
  toFile: boolean;
  pipedTo?: Command;
  /** Set once it is known to be a group. */
  group?: Group;
}
interface Group {
  readonly closer: string;
  readonly itself: Command | undefined;
  /** The folder it is in, over those `pushd` left. A subshell has its own. */
  folders: Array<string>;
  /** Nothing in it runs, or its output goes elsewhere. */
  off: boolean;
  hidden: boolean;
  /** How its last command ended, when its own name says so: `false && cat …` reads nothing. */
  ended: "true" | "false" | undefined;
  skipped: boolean;
  branchOff: boolean;
}

const makeGroup = (closer: string, itself?: Command): Group => ({
  closer,
  itself,
  folders: [],
  off: false,
  hidden: false,
  ended: undefined,
  skipped: false,
  branchOff: false,
});

/** The commands of a script, each group before what it holds. */
const commandsOf = (script: string, root: Group) => {
  const commands: Array<Command> = [];
  const open = (after: string, within: Group) => {
    const command: Command = { words: [], after, within, toFile: false };
    commands.push(command);
    return command;
  };
  let current = open("", root);
  const starts = () => current.words.length === 0 && current.group === undefined;
  const openGroup = (closer: string) => {
    current.group = makeGroup(closer, current);
    current = open("", current.group);
  };
  const close = () => {
    current = current.within.itself ?? current;
  };
  const tags: Array<string> = [];
  let awaits: "target" | "tag" | undefined;
  // How deep in a `$( … )`, whose output goes to the command around it.
  let captured = 0;
  const token = new RegExp(SHELL_TOKEN);
  for (let found = token.exec(script); found !== null; found = token.exec(script)) {
    if (commands.length >= MOST_COMMANDS) break;
    const [, operator, word] = found;
    if (word !== undefined) {
      if (awaits === "tag") {
        const tag = unquoted(word).replace(/^-/, "").replaceAll("\\", "");
        if (/^[A-Za-z_]/.test(tag)) tags.push(tag);
      } else if (awaits === undefined && captured === 0) {
        const closer = GROUPS.get(word);
        if (!starts()) current.words.push(unquoted(word));
        else if (word === current.within.closer) close();
        else if (closer !== undefined) {
          openGroup(closer);
          if (word === "for" || word === "case") current.words.push(word);
        } else if (BRANCHES.includes(word)) current.branch = word;
        else current.words.push(unquoted(word));
      }
      awaits = undefined;
      continue;
    }
    if (operator === undefined) continue;
    if (operator === "\n" && tags.length > 0) {
      token.lastIndex = tags
        .splice(0)
        .reduce((at, tag) => heredocBodyEnd(script, at, tag), found.index);
    }
    if (operator.endsWith("(")) {
      if (operator === "(" && captured === 0 && starts()) {
        openGroup(")");
        continue;
      }
      if (captured === 0) current.words.push("$");
      captured += 1;
      awaits = undefined;
    } else if (operator === ")" && captured > 0) captured -= 1;
    else if (operator === ")" && current.within.closer === ")") close();
    else if (operator.includes("<<")) awaits = operator.includes("<<<") ? "target" : "tag";
    else if (captured > 0) continue;
    else if (operator.includes(">")) {
      awaits = "target";
      if (!operator.startsWith("2")) current.toFile = true;
    } else if (!operator.includes("<") && !(operator === "\n" && starts())) {
      const next = open(operator, current.within);
      if (operator === "|") current.pipedTo = next;
      current = next;
    }
  }
  return commands;
};

/** Whether awk prints lines as it reads them, not only a result at the end. */
const printsLines = (args: ReadonlyArray<string>) => {
  const program = args.find(
    (arg, at) => !arg.startsWith("-") && !/^-[vF]$/.test(args[at - 1] ?? ""),
  );
  return /print|[^\s{}]\s*$/.test(program?.split(/\bEND\b/)[0] ?? "");
};

/** What a command runs, past the variables and words said before it. */
const ranBy = ({ words, group }: Command) => {
  if (group !== undefined) return { name: "", args: [], sets: [], reads: false };
  const at = words.findIndex((word) => !ASSIGNS.test(word) && !LEADS.includes(word));
  if (at === -1) return { name: "", args: [], sets: words, reads: false };
  const said = words[at]!.split("/").at(-1)!;
  const name = said === "read" && words[at - 1] === "rtk" ? "cat" : said;
  const args = words.slice(at + 1);
  const edits = /^(?:sed|g?awk)$/.test(name) && args.some((arg) => EDITS_IN_PLACE.test(arg));
  const reads = READERS.includes(name) && !edits && (!name.endsWith("awk") || printsLines(args));
  return { name, args, sets: [], reads };
};

/** What the variables a script sets hold: one value each, or those of a loop. */
const makeVariables = () => {
  const values = new Map<string, ReadonlyArray<string>>();
  let valuesLeft = MOST_VALUES;
  let textLeft = MOST_TEXT;
  const valueAt = (held: ReadonlyArray<string> | undefined, at: number) =>
    held?.length === 1 ? held[0] : held?.[at];
  /** `word` for each value of its variables; undefined past a bound, before any text is made. */
  const unfold = (word: string): ReadonlyArray<string> | undefined => {
    if (word.length > LONGEST_PATH) return undefined;
    const uses = Array.from(word.matchAll(VARIABLE), ([whole, bare, braced]) => ({
      whole,
      held: values.get(bare ?? braced ?? ""),
    }));
    if (uses.every(({ held }) => held === undefined)) return [word];
    const most = Math.max(...uses.map(({ held }) => held?.length ?? 1));
    if (most > valuesLeft) return undefined;
    valuesLeft -= most;
    let text = 0;
    for (let at = 0; at < most; at++) {
      let length = word.length;
      for (const { whole, held } of uses) {
        length += (valueAt(held, at) ?? whole).length - whole.length;
      }
      text += length;
      if (length > LONGEST_PATH || text > textLeft) return undefined;
    }
    textLeft -= text;
    return Array.from({ length: most }, (_, at) => {
      let use = 0;
      return word.replaceAll(VARIABLE, (whole) => valueAt(uses[use++]?.held, at) ?? whole);
    });
  };
  const expand = (word: string) => unfold(word) ?? [word];
  const set = (name: string, words: ReadonlyArray<string>) => {
    const held: Array<string> = [];
    for (const word of words) {
      const unfolded = unfold(word);
      if (unfolded === undefined || unfolded.some((value) => WORKED_OUT.test(value))) {
        values.delete(name);
        return;
      }
      for (const value of unfolded) held.push(value);
    }
    values.set(name, held);
  };
  return { expand, set };
};

/**
 * The files named `name` that `script`, run in `cwd`, shows: read by a command that only reads, to
 * its output. As many, in the same order, whatever `cwd` is.
 */
export const filesShown = (script: string, cwd: string, name: string) => {
  const root = { ...makeGroup(""), folders: [fromRoot(cwd)] };
  const commands = commandsOf(script, root).map((command) => ({ command, ran: ranBy(command) }));
  /** The commands whose output comes out of the pipes they are in. */
  const shown = new Set<Command>();
  /** Those that also let through what is piped to them. */
  const passes = new Set<Command>();
  for (const { command, ran } of commands.toReversed()) {
    if (command.toFile || (command.pipedTo && !passes.has(command.pipedTo))) continue;
    shown.add(command);
    if (ran.reads || ran.name === "tee") passes.add(command);
  }
  const files: Array<string> = [];
  let foldersLeft = MOST_TEXT;
  const variables = makeVariables();
  for (const { command, ran } of commands) {
    const { within, after, branch, group } = command;
    if (branch !== undefined) {
      within.branchOff = (branch === "then" || branch === "do") && within.ended === "false";
    }
    if (after !== "|") {
      within.skipped =
        within.off ||
        within.branchOff ||
        (after === "&&" && within.ended === "false") ||
        (after === "||" && within.ended === "true");
    }
    if (group !== undefined) {
      group.off = within.skipped;
      group.hidden = within.hidden || !shown.has(command);
      group.folders = group.closer === ")" ? within.folders.slice(-1) : within.folders;
    }
    if (within.skipped) continue;
    within.ended = ran.name === "true" || ran.name === "false" ? ran.name : undefined;
    for (const word of ran.sets) {
      const [, variable, value] = ASSIGNS.exec(word) ?? [];
      if (variable !== undefined && value !== undefined) variables.set(variable, [value]);
    }
    const [first, second] = ran.args;
    const folder = within.folders.at(-1)!;
    if (ran.name === "for" && first !== undefined && second === "in") {
      variables.set(first, ran.args.slice(2));
    } else if ((ran.name === "cd" || ran.name === "pushd") && first !== undefined) {
      const [to = first, ...others] = variables.expand(first);
      const next = seenFrom(folder, others.length === 0 ? to : first);
      const isKept = next.length <= LONGEST_PATH && next.length <= foldersLeft;
      if (isKept) foldersLeft -= next.length;
      if (ran.name === "cd") within.folders.pop();
      within.folders.push(isKept ? next : folder);
    } else if (ran.name === "popd" && within.folders.length > 1) within.folders.pop();
    else if (ran.reads && !within.hidden && shown.has(command)) {
      for (const arg of ran.args) {
        if (arg.startsWith("-") || ASSIGNS.test(arg)) continue;
        for (const file of variables.expand(arg)) {
          if (!file.endsWith(name)) continue;
          if (files.length === MOST_FILES) return files;
          const path = seenFrom(folder, file);
          // Kept all the same, so that the others stay in step whatever `cwd` is.
          files.push(path.length > LONGEST_PATH ? "" : path);
        }
      }
    }
  }
  return files;
};
