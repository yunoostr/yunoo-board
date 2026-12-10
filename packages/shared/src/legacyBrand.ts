// Names from before the rename to yunoo that installs, repositories and saved data still hold.
// scripts/rename-brand.ts leaves this file alone; nothing here may name something new.

/** The old product name as identifiers spelled it, such as the `t3code:` storage key prefix. */
export const LEGACY_IDENTIFIER = "t3code";

/** The global workflow files called before the rename, as in `T3.workflow(…)`. */
export const LEGACY_WORKFLOW_GLOBAL = "T3";

/** The import the vendored ghostty-write-pty.wasm was built with; renaming needs a rebuild. */
export const GHOSTTY_WRITE_PTY_IMPORT = "t3_write_pty";

/** The CLI launcher's name in installs and service units written before the rename. */
export const LEGACY_LAUNCHER_NAME = "t3";

/** The project file read when a repository has no `yunoo.json`. */
export const LEGACY_PROJECT_FILE_NAME = "t3.json";

/** The repository folder that held `vcs.json` before the rename. */
export const LEGACY_PROJECT_CONFIG_DIR = ".t3code";

/** The home folder name before the rename; its worktrees stay there (see legacyHome.ts). */
export const LEGACY_HOME_DIR_NAME = ".t3";

/** Checkpoint refs live in users' repositories under this root; moving it would orphan them. */
export const CHECKPOINT_REF_ROOT = "refs/t3";

/** The background service as installed before the rename, for each service manager. */
export const LEGACY_BOOT_SERVICE = {
  systemdUnitFile: "t3code.service",
  launchdLabel: "com.t3tools.t3code.service",
  taskDirectory: "t3code",
  taskFile: "t3code-task.xml",
  taskName: (domain: string, userName: string) => `t3code-${domain}-${userName}`,
} as const;

/** Desktop `userData` folders before the rename. The V2 ones are copied once into the new one. */
export const LEGACY_DESKTOP_USER_DATA_DIRS = {
  development: "t3code-dev",
  production: "t3code-v2",
  v1Development: "T3 Code (Dev)",
  v1Production: "T3 Code (Alpha)",
  v1Unnamed: "t3code",
} as const;

/** The dark variant of the chat theme, saved before themes had an appearance of their own. */
export const LEGACY_DARK_THEME_ID = "t3-chat-dark";

/** Theme ids saved in preferences and settings before the rename, and the ids they now mean. */
export const LEGACY_THEME_IDS: Readonly<Record<string, string>> = {
  "t3-code": "yunoo",
  "t3-chat": "yunoo-chat",
  [LEGACY_DARK_THEME_ID]: "yunoo-chat",
  "t3-grove": "grove",
  "t3-ocean": "ocean",
  "t3-ember": "ember",
  "t3-iris": "iris",
};

/** `themeId` in today's spelling. */
export const renamedThemeId = (themeId: string): string =>
  Object.hasOwn(LEGACY_THEME_IDS, themeId) ? (LEGACY_THEME_IDS[themeId] ?? themeId) : themeId;

/** The prefix of the `-context:` and `-citation:` link schemes in messages saved before the rename. */
export const LEGACY_LINK_SCHEME_PREFIX = "t3";

const LEGACY_LINK_SCHEME = /^t3-(?=(?:context|citation):)/;

/** A context or quote link saved before the rename, in today's scheme. */
export const renamedLinkHref = (href: string): string => href.replace(LEGACY_LINK_SCHEME, "yunoo-");

/** The origin of hosted thread links saved in messages before the rename; read, never written. */
export const LEGACY_HOSTED_THREAD_LINK_ORIGIN = "https://app.t3.codes";

/** The key of an MCP app in saved tool outputs. Outputs saved before the rename hold it, so it stays. */
export const MCP_APP_OUTPUT_KEY = "t3McpApp";

/** The OAuth `software_id` peer links registered with before the rename. */
export const LEGACY_PEER_LINK_SOFTWARE_ID = "t3code-peer-link";

/**
 * The git config keys, under `branch.<name>.`, that recorded the base a branch was cut from
 * before the rename. Branches created then still carry them.
 */
export const LEGACY_BRANCH_BASE_CONFIG = {
  base: "t3-merge-base",
  baseRef: "t3-merge-base-ref",
} as const;

/** The session cookie prefix before the rename; browsers that signed in then still send it. */
export const LEGACY_SESSION_COOKIE_NAME = "t3_session";

/** The MCP header an OAuth client used to narrow its modes before the rename. */
export const LEGACY_MODE_LIMIT_HEADER = "t3-mode-limit";

/** The prefix of yunoo's own ACP option ids and values in model selections saved before the rename. */
export const LEGACY_ACP_ID_PREFIX = "_t3/";

const LEGACY_STORAGE_KEY = /^t3(?:code)?(?=[:.-])/;

/**
 * The key a browser storage entry moved to, or null when `key` is not an old one. Keys were
 * renamed by prefix only, such as `t3code:theme` to `yunoo:theme`.
 */
export const renamedStorageKey = (key: string): string | null =>
  LEGACY_STORAGE_KEY.test(key) ? key.replace(LEGACY_STORAGE_KEY, "yunoo") : null;

/** A tool name saved before the rename, such as `mcp__t3-code__t3_thread_read`, in today's spelling. */
export const renamedMcpToolName = (name: string): string =>
  name
    .replace(/(^|mcp[-_]{1,2}|[.:/])t3[-_ ]?code(?=$|[-_.:/ ])/i, "$1yunoo")
    .replace(/(?<![A-Za-z0-9])t3_/g, "yunoo_");
