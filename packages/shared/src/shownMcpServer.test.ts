import type { McpServerTransport } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  HIDDEN,
  holdsHidden,
  mcpServerSummary,
  restoreShownTransport,
  shownAddress,
  shownCommand,
  shownTransport,
} from "./shownMcpServer.ts";

const http: McpServerTransport = {
  type: "http",
  url: "https://user:pw-key@mcp.example.com/s/path-key/mcp?token=query-key#hash-key",
  headers: [
    { name: "Authorization", value: "Bearer header-key", sensitive: true },
    { name: "X-Team", value: "plain-key", sensitive: false },
    { name: "X-Token", value: "Bearer ${TOKEN}", sensitive: false },
  ],
  oauth: {
    clientId: "client",
    issuer: "https://login.example.com/tenant-key/v2",
    clientSecret: { value: "oauth-key", sensitive: false },
  },
};
const stdio: McpServerTransport = {
  type: "stdio",
  command: "/home/someone/folder-key/server",
  args: ["-y", "--dsn=postgres://u:args-key@db"],
  env: [
    { name: "API_KEY", value: "env-key", sensitive: false },
    { name: "EMPTY", value: "", sensitive: false },
  ],
};

describe("shownAddress", () => {
  it.each([
    ["https://mcp.linear.app/mcp", "https://mcp.linear.app/mcp"],
    ["http://localhost:3000/api/v1/sse/", "http://localhost:3000/api/v1/sse/"],
    ["http://[::1]:3000/mcp", "http://[::1]:3000/mcp"],
    ["${MCP_URL}", "${MCP_URL}"],
    ["${MCP_URL}/mcp", "${MCP_URL}/mcp"],
    ["https://${HOST}:${PORT}/mcp", "https://${HOST}:${PORT}/mcp"],
    ["https://mcp.example.com/hunter", "https://mcp.example.com/•••"],
    ["https://mcp.example.com/mcp?key=a", "https://mcp.example.com/•••"],
    ["https://mcp.example.com/mcp/../abc", "https://mcp.example.com/•••"],
    ["https://key@mcp.example.com/mcp", "https://mcp.example.com/•••"],
    ["https://a:b@c@mcp.example.com", "https://mcp.example.com/•••"],
    ["https://s8f7a6d5c4b3a2f1e0d9c8.example.com/mcp", "https://•••.example.com/mcp"],
    ["${MCP_URL:-https://mcp.example.com/abc}", "${MCP_URL}/•••"],
    ["https://mcp.example.com\\abc", "https://mcp.example.com/•••"],
    ["not an address", "•••"],
  ])("shows %s as %s", (address, shown) => expect(shownAddress(address)).toBe(shown));
});

describe("shownCommand", () => {
  it.each([
    ["npx", "npx"],
    ["/usr/bin/node", "•••/node"],
    ["C:\\tools\\server.exe", "•••/server.exe"],
    ["${SERVER}", "${SERVER}"],
    ["${SERVER:-abc}", "•••"],
    ["KEY=abc server", "•••"],
    ["sk0123456789012345678901", "•••"],
  ])("shows %s as %s", (command, shown) => expect(shownCommand(command)).toBe(shown));
});

describe("shownTransport", () => {
  it("shows no key, wherever it was written", () => {
    for (const transport of [http, stdio]) {
      expect(JSON.stringify(shownTransport(transport))).not.toMatch(/-key/);
      expect(mcpServerSummary(transport)).not.toMatch(/-key/);
    }
    expect(mcpServerSummary(stdio)).toBe("•••/server •••");
  });

  it("comes back as it was saved, whatever else changed with it", () => {
    for (const transport of [http, stdio]) {
      const restored = restoreShownTransport(shownTransport(transport), transport);
      expect(holdsHidden(restored)).toBe(false);
      // A sensitive value isn't in the settings: saving it hidden keeps it.
      expect(restored).toEqual(
        transport === http
          ? {
              ...http,
              headers: [
                { name: "Authorization", value: "", sensitive: true, valueRedacted: true },
                ...http.headers.slice(1),
              ],
            }
          : stdio,
      );
      expect(
        restoreShownTransport(shownTransport(transport), transport, { secrets: true }),
      ).toEqual(transport);
    }
  });

  it("follows a renamed variable, and takes a value typed over a hidden one", () => {
    const shown = shownTransport(stdio) as Extract<McpServerTransport, { type: "stdio" }>;
    const [apiKey] = shown.env;
    const restored = restoreShownTransport(
      {
        ...shown,
        env: [
          { ...apiKey!, name: "KEY", storedAs: { server: "db", variable: "API_KEY" } },
          { name: "EMPTY", value: "typed", sensitive: true },
        ],
      },
      stdio,
      { serverSaved: (server) => (server === "db" ? stdio : undefined) },
    );
    expect(restored).toMatchObject({
      env: [
        { name: "KEY", value: "env-key", sensitive: false },
        { name: "EMPTY", value: "typed", sensitive: true },
      ],
    });
  });

  it("leaves a hidden part it can't place, for the save to refuse", () => {
    const shown = shownTransport(http);
    expect(holdsHidden(restoreShownTransport(shown, undefined))).toBe(true);
    expect(holdsHidden(restoreShownTransport(shown, stdio))).toBe(true);
    expect(
      holdsHidden(
        restoreShownTransport(
          { type: "http", url: `https://other.example/${HIDDEN}`, headers: [] },
          http,
        ),
      ),
    ).toBe(true);
  });
});
