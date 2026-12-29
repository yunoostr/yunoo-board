import type { McpServerConfig, McpServerTransport, McpServerVariable } from "@yunoo/contracts";
import { HIDDEN } from "@yunoo/shared/shownMcpServer";

/** An environment variable or header being edited. */
export interface McpVariableDraft {
  readonly id: number;
  readonly name: string;
  readonly value: string;
  readonly sensitive: boolean;
  /** The name the environment saved its secret value under; the value isn't sent to clients. */
  readonly savedAs?: string;
}

/** The key a server at an address asks for, which goes in its Authorization header. */
export interface McpKeyDraft {
  /** Typed here; empty keeps a saved one. */
  readonly value: string;
  /** The header the environment saved it under; the key isn't sent to clients. */
  readonly savedAs?: string;
}

export interface McpServerDraft {
  /** The name shown for it. Agents know it by a key made from it once, when it is added. */
  readonly name: string;
  readonly kind: "stdio" | "http";
  readonly command: string;
  /** One argument per line, so an argument can hold spaces. */
  readonly args: string;
  /** The saved arguments, kept exactly while the text above is unchanged. */
  readonly savedArgs?: ReadonlyArray<string>;
  readonly url: string;
  /** Only for an address. */
  readonly key: McpKeyDraft;
  readonly variables: ReadonlyArray<McpVariableDraft>;
  /** A client registered with the server's sign-in, for servers that don't register one. */
  readonly oauth: McpOAuthDraft;
}

export interface McpOAuthDraft {
  /** Manual registration: the user's own client. Off, yunoo registers one itself. */
  readonly manual: boolean;
  readonly clientId: string;
  /** Typed here; empty keeps a saved one. */
  readonly clientSecret: string;
  /** The environment holds a secret for this client, which clients never see. */
  readonly secretSaved: boolean;
  readonly issuer: string;
  readonly tokenEndpoint: string;
}

let nextVariableId = 0;
export const newVariableDraft = (): McpVariableDraft => ({
  id: nextVariableId++,
  name: "",
  value: "",
  sensitive: true,
});

const isAuthorization = (name: string) => name.trim().toLowerCase() === "authorization";

export function draftOf(name: string, transport?: McpServerTransport): McpServerDraft {
  const saved =
    transport === undefined ? [] : transport.type === "stdio" ? transport.env : transport.headers;
  // One that is a reference to a variable shows as the header it is.
  const key =
    transport?.type === "http"
      ? saved.find((header) => isAuthorization(header.name) && header.valueRedacted === true)
      : undefined;
  const variables = saved
    .filter((variable) => variable !== key)
    .map((variable) => ({
      id: nextVariableId++,
      name: variable.name,
      value: variable.value,
      sensitive: variable.sensitive,
      ...(variable.valueRedacted === true ? { savedAs: variable.name } : {}),
    }));
  return {
    name,
    kind: transport?.type ?? "http",
    command: transport?.type === "stdio" ? transport.command : "",
    args: transport?.type === "stdio" ? transport.args.join("\n") : "",
    ...(transport?.type === "stdio" ? { savedArgs: transport.args } : {}),
    url: transport?.type === "http" ? transport.url : "",
    key: key === undefined ? { value: "" } : { value: "", savedAs: key.name },
    variables,
    oauth: oauthDraftOf(transport?.type === "http" ? transport.oauth : undefined),
  };
}

function oauthDraftOf(
  oauth: Extract<McpServerTransport, { type: "http" }>["oauth"] | undefined,
): McpOAuthDraft {
  return {
    manual: oauth !== undefined,
    clientId: oauth?.clientId ?? "",
    clientSecret:
      oauth?.clientSecret?.valueRedacted === true ? "" : (oauth?.clientSecret?.value ?? ""),
    secretSaved: oauth?.clientSecret?.valueRedacted === true,
    issuer: oauth?.issuer ?? "",
    tokenEndpoint: oauth?.tokenEndpoint ?? "",
  };
}

/** A saved secret the user hasn't replaced: the server keeps it when it comes back empty. */
export const keepsSavedValue = (variable: McpVariableDraft) =>
  variable.savedAs !== undefined && variable.value.length === 0;

export type McpServerDraftProblem =
  | { readonly field: "name"; readonly reason: "missing" | "long" | "taken" }
  /** `hidden`: a part was typed around the marks that stand for what is saved. */
  | { readonly field: "command" | "url"; readonly reason: "missing" | "invalid" | "hidden" }
  | { readonly field: "args"; readonly reason: "hidden" }
  | {
      readonly field: "issuer" | "tokenEndpoint" | "clientId";
      readonly reason: "invalid" | "missing" | "hidden";
    }
  | {
      readonly field: "variable";
      readonly id: number;
      readonly reason: "name" | "duplicate" | "value";
    };

const NAME_MAX_CHARS = 80;
const VARIABLE_NAME = /^[^\s=:]+$/;
// The server expands `${NAME}`, `${NAME:-default}` and `${env:NAME}` when a session starts.
const ENVIRONMENT_REFERENCE = /\$\{(?:env:)?[A-Za-z_][A-Za-z0-9_]*(?::-[^}]*)?\}/g;

/** Whether `url` is an http(s) URL once expanded. A leading reference can supply the scheme. */
function isHttpUrl(url: string) {
  if (url.search(ENVIRONMENT_REFERENCE) === 0) return true;
  // A port needs digits, but a numeric last host label (`mcp.0`) is parsed as a bad IPv4.
  const filled = url.replace(ENVIRONMENT_REFERENCE, (_, offset: number) =>
    /:\d*$/.test(url.slice(0, offset)) ? "0" : "x",
  );
  return URL.canParse(filled) && /^https?:$/.test(new URL(filled).protocol);
}

/**
 * The first thing stopping a save, if any. `taken` holds the names the other servers show. `saved`
 * is the server being edited, whose hidden parts may come back as they are.
 */
export function draftProblem(
  draft: McpServerDraft,
  taken: ReadonlySet<string>,
  saved?: McpServerTransport,
): McpServerDraftProblem | undefined {
  const name = draft.name.trim();
  if (name.length === 0) return { field: "name", reason: "missing" };
  if (name.length > NAME_MAX_CHARS) return { field: "name", reason: "long" };
  const shown = name.toLowerCase();
  if ([...taken].some((other) => other.toLowerCase() === shown)) {
    return { field: "name", reason: "taken" };
  }
  const hides = (value: string, previous: string | undefined) =>
    value.includes(HIDDEN) && value !== previous;
  if (draft.kind === "stdio") {
    const command = draft.command.trim();
    if (command.length === 0) return { field: "command", reason: "missing" };
    const previous = saved?.type === "stdio" ? saved : undefined;
    if (hides(command, previous?.command)) return { field: "command", reason: "hidden" };
    if (hides(draft.args, previous?.args.join("\n"))) return { field: "args", reason: "hidden" };
  }
  if (draft.kind === "http") {
    const previous = saved?.type === "http" ? saved : undefined;
    const url = draft.url.trim();
    if (url.length === 0) return { field: "url", reason: "missing" };
    if (hides(url, previous?.url)) return { field: "url", reason: "hidden" };
    if (url !== previous?.url && !isHttpUrl(url)) return { field: "url", reason: "invalid" };
    const { oauth } = draft;
    if (oauth.manual) {
      if (oauth.clientId.trim().length === 0) return { field: "clientId", reason: "missing" };
      for (const field of ["issuer", "tokenEndpoint"] as const) {
        const value = oauth[field].trim();
        if (value.length === 0 || value === previous?.oauth?.[field]) continue;
        if (value.includes(HIDDEN)) return { field, reason: "hidden" };
        if (!URL.canParse(value) || !/^https?:$/.test(new URL(value).protocol)) {
          return { field, reason: "invalid" };
        }
      }
    }
  }
  const seen = new Set<string>(keyHeader(draft, "") === undefined ? [] : ["authorization"]);
  for (const variable of draft.variables) {
    const variableName = variable.name.trim();
    if (!VARIABLE_NAME.test(variableName)) {
      return { field: "variable", id: variable.id, reason: "name" };
    }
    const key = draft.kind === "http" ? variableName.toLowerCase() : variableName;
    if (seen.has(key)) return { field: "variable", id: variable.id, reason: "duplicate" };
    seen.add(key);
    if (variable.value.length === 0 && variable.sensitive && !keepsSavedValue(variable)) {
      return { field: "variable", id: variable.id, reason: "value" };
    }
  }
  return undefined;
}

function variableOf(serverName: string, variable: McpVariableDraft): McpServerVariable {
  const name = variable.name.trim();
  const { savedAs } = variable;
  if (savedAs === undefined || variable.value.length > 0) {
    return { name, value: variable.value, sensitive: variable.sensitive };
  }
  return {
    name,
    value: "",
    sensitive: true,
    valueRedacted: true,
    // A renamed variable tells the server where its secret was saved, so the save moves it.
    ...(savedAs === name ? {} : { storedAs: { server: serverName, variable: savedAs } }),
  };
}

/** The key as the header that carries it. One typed with its own scheme goes as it is. */
function keyHeader(draft: McpServerDraft, serverName: string): McpServerVariable | undefined {
  if (draft.kind !== "http") return undefined;
  const { savedAs } = draft.key;
  const value = draft.key.value.trim();
  if (value.length > 0) {
    return {
      name: savedAs ?? "Authorization",
      value: /\s/.test(value) ? value : `Bearer ${value}`,
      sensitive: true,
    };
  }
  return savedAs === undefined
    ? undefined
    : variableOf(serverName, { id: -1, name: savedAs, value: "", sensitive: true, savedAs });
}

/** The registered client, or none: yunoo then registers one itself when the server allows it. */
function oauthOf(oauth: McpOAuthDraft): Extract<McpServerTransport, { type: "http" }>["oauth"] {
  const clientId = oauth.clientId.trim();
  if (!oauth.manual || clientId.length === 0) return undefined;
  const clientSecret =
    oauth.clientSecret.length > 0
      ? { value: oauth.clientSecret, sensitive: true }
      : oauth.secretSaved
        ? { value: "", sensitive: true, valueRedacted: true }
        : undefined;
  return {
    clientId,
    ...(oauth.issuer.trim().length === 0 ? {} : { issuer: oauth.issuer.trim() }),
    ...(oauth.tokenEndpoint.trim().length === 0
      ? {}
      : { tokenEndpoint: oauth.tokenEndpoint.trim() }),
    ...(clientSecret === undefined ? {} : { clientSecret }),
  };
}

/** What to save, or to try before that. `serverName` is the key agents know the server by. */
export function transportOf(draft: McpServerDraft, serverName: string): McpServerTransport {
  const variables = draft.variables.map((variable) => variableOf(serverName, variable));
  if (draft.kind === "stdio") {
    return {
      type: "stdio",
      command: draft.command.trim(),
      // Lines can't hold an empty argument or a line break, so untouched ones stay as saved.
      args:
        draft.savedArgs !== undefined && draft.args === draft.savedArgs.join("\n")
          ? draft.savedArgs
          : draft.args.split("\n").filter((arg) => arg.trim().length > 0),
      env: variables,
    };
  }
  const key = keyHeader(draft, serverName);
  const oauth = oauthOf(draft.oauth);
  return {
    type: "http",
    url: draft.url.trim(),
    headers: key === undefined ? variables : [key, ...variables],
    ...(oauth === undefined ? {} : { oauth }),
  };
}

/** The config to save. `previous` is the server being edited: its on/off switch carries over. */
export function configOf(
  draft: McpServerDraft,
  serverName: string,
  previous?: McpServerConfig,
): McpServerConfig {
  const label = draft.name.trim();
  return {
    enabled: previous?.enabled ?? true,
    transport: transportOf(draft, serverName),
    // Absent, the server keeps the saved one: a name put back to the key is sent too.
    ...(label === serverName && previous?.label === undefined ? {} : { label }),
  };
}

/** Whether two transports are the same thing to try. A saved one with nothing typed is. */
export const isSameTransport = (left: McpServerTransport, right: McpServerTransport) =>
  comparable(left) === comparable(right);

const comparable = (transport: McpServerTransport) => {
  const variables = (list: ReadonlyArray<McpServerVariable>) =>
    list
      .map(({ name, sensitive, storedAs, value, valueRedacted }) =>
        JSON.stringify([name, value, sensitive, valueRedacted === true, storedAs ?? null]),
      )
      .toSorted();
  return JSON.stringify(
    transport.type === "stdio"
      ? [transport.command, transport.args, variables(transport.env)]
      : [
          transport.url,
          variables(transport.headers),
          transport.oauth === undefined
            ? null
            : [
                transport.oauth.clientId,
                transport.oauth.issuer ?? "",
                transport.oauth.tokenEndpoint ?? "",
                transport.oauth.clientSecret?.value ?? "",
                transport.oauth.clientSecret?.valueRedacted === true,
              ],
        ],
  );
};
