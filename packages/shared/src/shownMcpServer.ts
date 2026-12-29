import type { McpServerOAuth, McpServerTransport, McpServerVariable } from "@yunoo/contracts";

/**
 * What of a saved MCP server leaves the environment. An address, a command, a variable or a header
 * can hold a key whether or not it was marked as one, so a client only gets the part that can't:
 * the machine an address names, the program a command runs, and `${NAME}` references.
 *
 * Every form that hides something holds `HIDDEN`, so a form sent back tells what to keep.
 */
export const HIDDEN = "•••";

const NAME = "[A-Za-z_][A-Za-z0-9_]*";
const REFERENCE = `\\$\\{(?:env:)?${NAME}\\}`;
const LEADING_REFERENCE = new RegExp(`^\\$\\{((?:env:)?${NAME})(:-[^}]*)?\\}`);
const ONLY_REFERENCES = new RegExp(`^(?:(?:Bearer|Basic|Token) )?(?:${REFERENCE})+$`, "i");
/** Path parts too common to be a key. Anything else is hidden, a readable word included. */
const COMMON_PATH =
  /^(?:\/(?:api|beta|http|mcp|public|rpc|server|servers|sse|stream|streamable|v\d{1,2})?)*$/i;
const HOST = new RegExp(
  `^(?:[\\p{L}\\p{N}._-]|${REFERENCE})+(?::(?:\\d{1,5}|${REFERENCE}))?$`,
  "u",
);
const IPV6_HOST = /^\[[0-9a-f:.]+\](?::\d{1,5})?$/i;
const PROGRAM = /^[\p{L}\p{N}._+@-]{1,64}$/u;

/** Long and mixed with digits, as a generated key is. */
const looksGenerated = (text: string) => text.length >= 20 && /\d/.test(text);

const shownHost = (host: string) =>
  IPV6_HOST.test(host)
    ? host
    : !HOST.test(host)
      ? HIDDEN
      : host
          .split(".")
          .map((label) => (!label.includes("${") && looksGenerated(label) ? HIDDEN : label))
          .join(".");

const shownPath = (path: string) => (COMMON_PATH.test(path) ? path : `/${HIDDEN}`);

/** An address with everything but its machine hidden, unless its path is a common one. */
export function shownAddress(address: string): string {
  const reference = LEADING_REFERENCE.exec(address);
  if (reference !== null) {
    const path = address.slice(reference[0].length);
    const start = `\${${reference[1]}}`;
    // A default is written out in the address, so it is hidden like the rest.
    return reference[2] === undefined ? `${start}${shownPath(path)}` : `${start}/${HIDDEN}`;
  }
  const parts = /^(https?:\/\/)([^/?#\\]*)(.*)$/is.exec(address);
  if (parts === null) return HIDDEN;
  const [, scheme = "", authority = "", path = ""] = parts;
  const at = authority.lastIndexOf("@");
  return at === -1
    ? `${scheme}${shownHost(authority)}${shownPath(path)}`
    : `${scheme}${shownHost(authority.slice(at + 1))}/${HIDDEN}`;
}

/** The program a command runs, without the folder it is in. */
export function shownCommand(command: string): string {
  if (new RegExp(`^${REFERENCE}$`).test(command)) return command;
  const program = command.split(/[/\\]/).at(-1) ?? "";
  if (!PROGRAM.test(program) || looksGenerated(program)) return HIDDEN;
  return program === command ? command : `${HIDDEN}/${program}`;
}

const shownArguments = (args: ReadonlyArray<string>) => (args.length === 0 ? args : [HIDDEN]);

/** Whether a variable's value is only the names of the environment's own, or nothing. */
const isShownVariable = ({ sensitive, value }: Pick<McpServerVariable, "sensitive" | "value">) =>
  !sensitive && (value.length === 0 || ONLY_REFERENCES.test(value));

/** A variable or header as a client gets it: its value stays behind, sensitive or not. */
export function shownVariable(variable: McpServerVariable): McpServerVariable {
  const { valueRedacted, ...rest } = variable;
  if (isShownVariable(variable)) return rest;
  return {
    ...rest,
    value: "",
    sensitive: true,
    ...(variable.value.length > 0 || valueRedacted ? { valueRedacted: true } : {}),
  };
}

function shownOAuth(oauth: McpServerOAuth): McpServerOAuth {
  const { clientSecret } = oauth;
  const { valueRedacted, ...secret } = clientSecret ?? { value: "", sensitive: false };
  return {
    ...oauth,
    ...(oauth.issuer === undefined ? {} : { issuer: shownAddress(oauth.issuer) }),
    ...(oauth.tokenEndpoint === undefined
      ? {}
      : { tokenEndpoint: shownAddress(oauth.tokenEndpoint) }),
    ...(clientSecret === undefined
      ? {}
      : {
          clientSecret: isShownVariable(clientSecret)
            ? secret
            : {
                ...secret,
                value: "",
                sensitive: true,
                ...(clientSecret.value.length > 0 || valueRedacted ? { valueRedacted: true } : {}),
              },
        }),
  };
}

export const shownTransport = (transport: McpServerTransport): McpServerTransport =>
  transport.type === "stdio"
    ? {
        ...transport,
        command: shownCommand(transport.command),
        args: shownArguments(transport.args),
        env: transport.env.map(shownVariable),
      }
    : {
        ...transport,
        url: shownAddress(transport.url),
        headers: transport.headers.map(shownVariable),
        ...(transport.oauth === undefined ? {} : { oauth: shownOAuth(transport.oauth) }),
      };

/** What a row shows for a server: the machine it is on or the program it runs, never a secret. */
export const mcpServerSummary = (transport: McpServerTransport): string =>
  transport.type === "stdio"
    ? [shownCommand(transport.command), ...shownArguments(transport.args)].join(" ")
    : shownAddress(transport.url);

/**
 * `sent` with each shown form it holds put back to what `saved` has there: a client sends a server
 * whole to change one thing in it. `serverSaved` finds another server's config, for a variable
 * moved from it. A sensitive value is kept by saving it hidden, so it comes back only to a caller
 * that has the secrets in `saved` and asks for them with `secrets`.
 */
export function restoreShownTransport(
  sent: McpServerTransport,
  saved: McpServerTransport | undefined,
  {
    serverSaved = () => undefined,
    secrets = false,
  }: {
    readonly serverSaved?: (server: string) => McpServerTransport | undefined;
    readonly secrets?: boolean;
  } = {},
): McpServerTransport {
  const isKept = (value: { readonly sensitive: boolean; readonly value: string } | undefined) =>
    value !== undefined && value.value.length > 0 && (secrets || !value.sensitive);
  const text = (
    value: string,
    previous: string | undefined,
    shown: (value: string) => string,
  ): string => (previous !== undefined && value === shown(previous) ? previous : value);
  const variables = (
    list: ReadonlyArray<McpServerVariable>,
    of: (transport: McpServerTransport | undefined) => ReadonlyArray<McpServerVariable>,
  ) =>
    list.map((variable) => {
      if (variable.valueRedacted !== true || variable.value.length > 0) return variable;
      const { storedAs } = variable;
      const previous = of(storedAs === undefined ? saved : serverSaved(storedAs.server)).find(
        (candidate) => candidate.name === (storedAs?.variable ?? variable.name),
      );
      return previous !== undefined && isKept(previous)
        ? { name: variable.name, value: previous.value, sensitive: previous.sensitive }
        : variable;
    });
  if (sent.type === "stdio") {
    const previous = saved?.type === "stdio" ? saved : undefined;
    return {
      ...sent,
      command: text(sent.command, previous?.command, shownCommand),
      args:
        previous !== undefined &&
        previous.args.length > 0 &&
        sent.args.length === 1 &&
        sent.args[0] === HIDDEN
          ? previous.args
          : sent.args,
      env: variables(sent.env, (transport) => (transport?.type === "stdio" ? transport.env : [])),
    };
  }
  const previous = saved?.type === "http" ? saved : undefined;
  const { oauth } = sent;
  const secret = oauth?.clientSecret;
  const savedSecret = previous?.oauth?.clientSecret;
  return {
    ...sent,
    url: text(sent.url, previous?.url, shownAddress),
    headers: variables(sent.headers, (transport) =>
      transport?.type === "http" ? transport.headers : [],
    ),
    ...(oauth === undefined
      ? {}
      : {
          oauth: {
            ...oauth,
            ...(oauth.issuer === undefined
              ? {}
              : { issuer: text(oauth.issuer, previous?.oauth?.issuer, shownAddress) }),
            ...(oauth.tokenEndpoint === undefined
              ? {}
              : {
                  tokenEndpoint: text(
                    oauth.tokenEndpoint,
                    previous?.oauth?.tokenEndpoint,
                    shownAddress,
                  ),
                }),
            ...(secret?.valueRedacted === true &&
            secret.value.length === 0 &&
            savedSecret !== undefined &&
            isKept(savedSecret)
              ? { clientSecret: { value: savedSecret.value, sensitive: savedSecret.sensitive } }
              : {}),
          },
        }),
  };
}

/** Whether an address or a command still holds a hidden part, so it can't be saved or reached. */
export const holdsHidden = (transport: McpServerTransport): boolean =>
  (transport.type === "stdio"
    ? [transport.command, ...transport.args]
    : [transport.url, transport.oauth?.issuer ?? "", transport.oauth?.tokenEndpoint ?? ""]
  ).some((value) => value.includes(HIDDEN));
