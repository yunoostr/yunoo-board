// What people come to ask, and the part of the docs that answers. The search proposes them before
// anything is typed, and finds them by `words` too.
export const PROBLEMS = [
  {
    question: "My phone or another computer does not connect",
    answer: "remote-access#troubleshooting",
    words: "mobile tablet pair pairing offline disconnected connection fails cannot reach",
  },
  {
    question: "My provider does not show up",
    answer: "faq#why-is-my-provider-not-showing-up",
    words: "claude codex missing not found login signed path",
  },
  {
    question: "My agent asks before every action",
    answer: "permission-modes",
    words: "approval approve permission full access stop asking supervised",
  },
  {
    question: "Work stops when my computer sleeps",
    answer: "background-service",
    words: "always on awake closed laptop shut down background server",
  },
  {
    question: "Worktrees fill my disk",
    answer: "faq#worktrees-are-eating-my-disk-how-do-i-clean-them-up",
    words: "space full clean delete storage",
  },
] as const;

/** Words people type that a page does not use in its headings. */
export const OTHER_WORDS: Readonly<Record<string, string>> = {
  appearance: "dark light mode color",
  keybindings: "shortcut shortcuts hotkey keyboard change",
};
