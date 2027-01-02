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

/** Words people type that a page, or a part of it, does not use itself. */
export const OTHER_WORDS: Readonly<Record<string, string>> = {
  appearance: "dark light mode color",
  automations: "every morning day daily week recurring routine",
  "bot-keys": "api key token put save store",
  "bot-mail": "together collaborate talk each other",
  "bots-automations": "every morning day daily week remind reminder recurring routine",
  "bots-files": "delete remove restore backup",
  "bots-settings#change-its-face": "picture photo avatar",
  "bots-settings#memory": "remember forget forgot told",
  "composer#attach-files": "send picture photo screenshot",
  "composer#edit-an-earlier-prompt": "undo back cancel",
  diffs: "see changed changes modified edited",
  "faq#does-my-code-go-to-yunoo-servers": "privacy private sent send data upload",
  "faq#how-much-does-yunoo-cost": "free price pricing pay paid",
  install: "get started start begin setup download",
  "install#command-line": "uninstall remove",
  keybindings: "shortcut shortcuts hotkey keyboard change",
  "remote-access": "phone mobile tablet away",
  secrets: "password passwords token credentials safe",
  usage: "left remaining much quota limit",
  "voice-input": "talk speak microphone typing",
  vps: "server cloud rented hosting run",
};
