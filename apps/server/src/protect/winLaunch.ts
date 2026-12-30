/**
 * How Windows runs something as the bots: their service, which WIN_PROGRAM is, starts it for whoever
 * opens a pipe only the owner may. What Linux does with a shell script around a program, the service
 * does itself: those scripts are only their names here. The others run in Git for Windows' shell.
 * Plain node reads this file.
 */

const programData = () =>
  (process.env.ProgramData ?? "C:\\ProgramData").replaceAll("\\", "/").replace(/\/$/, "");

/** Protection's own folder: administrators alone write in it, but for what its folders say. */
export const WIN_ROOT = `${programData()}/yunoo-bots`;
/** The program the service runs, and the owner's side of its pipe. */
export const WIN_PROGRAM_FILE = `${WIN_ROOT}/program/yunoo-bots.exe`;

/** Every account, however it is named: signed in, of this computer, a service's or a folder's maker. */
export const WIN_ALL: ReadonlyArray<string> = [
  "S-1-1-0",
  "S-1-5-11",
  "S-1-5-32-545",
  "S-1-5-6",
  "S-1-2-0",
  "S-1-5-113",
];

/** The scripts the service does by itself, by the names it knows them. */
export const WIN_SCRIPTS = {
  launch: "yunoo:launch",
  signIn: "yunoo:sign-in",
  signInState: "yunoo:sign-in-state",
  stop: "yunoo:stop",
  read: "yunoo:read",
  readNamed: "yunoo:read-named",
  try: "yunoo:try",
  used: "yunoo:used",
  /** Whether the bots can open the file or folder `$1`: exits 0 when they can. */
  opens: "yunoo:opens",
  /**
   * What of git's settings and hooks in the folders `$1`… is the bots' own, or theirs to write:
   * prints the first and exits 4 or 3, 0 when there is none, 1 when it can't tell. Nothing is written.
   */
  writes: "yunoo:writes",
} as const;

/** The command that runs `script` with `args` as the bots; `settings` is git's for all of them. */
export const winAsBots = (
  script: string,
  args: ReadonlyArray<string>,
  settings: string,
  options: { readonly input?: boolean; readonly run?: string } = {},
) => ({
  command: WIN_PROGRAM_FILE,
  args: [
    "run",
    ...(options.input === true ? ["--input"] : []),
    ...(options.run === undefined ? [] : ["--run", options.run]),
    "--settings",
    settings,
    script,
    "yunoo-bot",
    ...args,
  ],
});
