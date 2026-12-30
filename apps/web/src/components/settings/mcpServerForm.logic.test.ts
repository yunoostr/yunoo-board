import type { McpServerConfig } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  configOf,
  draftOf,
  draftProblem,
  isSameTransport,
  transportOf,
} from "./mcpServerForm.logic";

const saved: McpServerConfig = {
  enabled: false,
  transport: {
    type: "http",
    url: "https://tracker.example/mcp",
    headers: [{ name: "Authorization", value: "", sensitive: true, valueRedacted: true }],
    oauth: { clientId: "yunoo" },
  },
};

describe("MCP server form", () => {
  it("keeps a saved secret, moves it on a rename, and keeps what the form doesn't edit", () => {
    const keyed: McpServerConfig = {
      enabled: false,
      transport: {
        type: "http",
        url: "https://tracker.example/•••",
        headers: [{ name: "X-Key", value: "", sensitive: true, valueRedacted: true }],
        oauth: { clientId: "yunoo" },
      },
    };
    const draft = draftOf("tracker", keyed.transport);
    expect(draftProblem(draft, new Set(), keyed.transport)).toBeUndefined();
    expect(configOf(draft, "tracker", keyed)).toEqual(keyed);

    const renamed = {
      ...draft,
      variables: draft.variables.map((variable) => ({ ...variable, name: "X-Api-Key" })),
    };
    expect(configOf(renamed, "tracker", keyed).transport).toMatchObject({
      headers: [
        {
          name: "X-Api-Key",
          valueRedacted: true,
          storedAs: { server: "tracker", variable: "X-Key" },
        },
      ],
    });
  });

  it("keeps arguments exactly unless they're edited", () => {
    const args = ["--label", "", "two\nlines"];
    const draft = draftOf("notes", { type: "stdio", command: "notes-mcp", args, env: [] });
    expect(transportOf(draft, "notes")).toMatchObject({ args });
    expect(transportOf({ ...draft, args: "--label\nnew" }, "notes")).toMatchObject({
      args: ["--label", "new"],
    });
  });

  it("saves a registered OAuth client, keeping its saved secret", () => {
    const withClient: McpServerConfig = {
      enabled: true,
      transport: {
        type: "http",
        url: "https://gmailmcp.googleapis.com/mcp/v1",
        headers: [],
        oauth: {
          clientId: "1234.apps.googleusercontent.com",
          clientSecret: { value: "", sensitive: true, valueRedacted: true },
        },
      },
    };
    expect(configOf(draftOf("gmail", withClient.transport), "gmail", withClient)).toEqual(
      withClient,
    );
    const cleared = draftOf("gmail", withClient.transport);
    expect(
      transportOf({ ...cleared, oauth: { ...cleared.oauth, manual: false } }, "gmail"),
    ).not.toHaveProperty("oauth");
  });

  it("asks for a value an import left behind", () => {
    const draft = draftOf("tracker", {
      type: "http",
      url: "https://tracker.example/mcp",
      headers: [{ name: "Authorization", value: "", sensitive: true }],
    });
    expect(draftProblem(draft, new Set())).toMatchObject({ field: "variable", reason: "value" });
  });

  it("accepts a URL that comes from an environment variable", () => {
    const draft = draftOf("tracker", {
      type: "http",
      url: "${MCP_URL:-https://tracker.example/mcp}",
      headers: [],
    });
    expect(draftProblem(draft, new Set())).toBeUndefined();
    expect(
      draftProblem({ ...draft, url: "https://mcp.${MCP_DOMAIN}:${MCP_PORT}/mcp" }, new Set()),
    ).toBeUndefined();
    expect(
      draftProblem({ ...draft, url: "https://mcp.1${MCP_DOMAIN}:8${MCP_PORT}/mcp" }, new Set()),
    ).toBeUndefined();
    expect(
      draftProblem({ ...draft, url: "tracker.example/mcp?token=${MCP_TOKEN}" }, new Set()),
    ).toMatchObject({ field: "url", reason: "invalid" });
  });

  it("puts a key in the Authorization header, and keeps, replaces or drops a saved one", () => {
    const typed = { ...draftOf("Tracker"), url: "https://tracker.example/mcp" };
    const headers = (value: string) =>
      transportOf({ ...typed, key: { value } }, "tracker") as { headers: unknown };
    const header = (value: string) => [{ name: "Authorization", value, sensitive: true }];
    expect(headers("").headers).toEqual([]);
    expect(headers(" abc ").headers).toEqual(header("Bearer abc"));
    expect(headers("Basic abc").headers).toEqual(header("Basic abc"));

    const draft = draftOf("tracker", saved.transport);
    expect(draft.variables).toEqual([]);
    expect(configOf(draft, "tracker", saved)).toEqual(saved);
    expect(transportOf({ ...draft, key: { ...draft.key, value: "new" } }, "tracker")).toMatchObject(
      { headers: header("Bearer new") },
    );
    expect(transportOf({ ...draft, key: { value: "" } }, "tracker")).toMatchObject({ headers: [] });
  });

  it("refuses a hidden part that was typed around, and takes one left as it is", () => {
    const http = { type: "http" as const, url: "https://tracker.example/•••", headers: [] };
    const address = draftOf("tracker", http);
    expect(draftProblem(address, new Set(), http)).toBeUndefined();
    expect(
      draftProblem({ ...address, url: "https://other.example/•••" }, new Set(), http),
    ).toMatchObject({ field: "url", reason: "hidden" });

    const stdio = { type: "stdio" as const, command: "•••/files", args: ["•••"], env: [] };
    const command = draftOf("files", stdio);
    expect(draftProblem(command, new Set(), stdio)).toBeUndefined();
    expect(transportOf(command, "files")).toEqual(stdio);
    expect(draftProblem({ ...command, args: "•••\n--all" }, new Set(), stdio)).toMatchObject({
      field: "args",
      reason: "hidden",
    });
    expect(transportOf({ ...command, args: "" }, "files")).toMatchObject({ args: [] });
  });

  it("names a server freely, once", () => {
    const draft = { ...draftOf("Base clients"), url: "https://base.example/mcp" };
    expect(draftProblem(draft, new Set(["Autre"]))).toBeUndefined();
    expect(draftProblem(draft, new Set(["base CLIENTS"]))).toEqual({
      field: "name",
      reason: "taken",
    });
    expect(draftProblem({ ...draft, name: " " }, new Set())).toMatchObject({ reason: "missing" });
    expect(configOf(draft, "base-clients")).toMatchObject({ label: "Base clients" });
    expect(configOf({ ...draft, name: "base" }, "base")).not.toHaveProperty("label");
    // Given back its key as a name, it says so: absent, the saved name would stay.
    const named = { ...configOf(draft, "base"), label: "Base clients" };
    expect(configOf({ ...draft, name: "base" }, "base", named)).toMatchObject({ label: "base" });
  });

  it("needs a new try once anything but the name changes", () => {
    const draft = draftOf("tracker", saved.transport);
    const again = (patch: Partial<typeof draft>) =>
      isSameTransport(transportOf({ ...draft, ...patch }, "tracker"), saved.transport);
    expect(again({ name: "Other" })).toBe(true);
    expect(again({ url: "https://tracker.example/v2/mcp" })).toBe(false);
    expect(again({ key: { ...draft.key, value: "new" } })).toBe(false);
  });
});
