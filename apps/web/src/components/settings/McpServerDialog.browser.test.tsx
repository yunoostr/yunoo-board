import { EnvironmentId, type McpServerConfig } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { useMcpServerDialog } from "./McpServerDialog";

const here = EnvironmentId.make("here");

const server = vi.hoisted(() => ({
  calls: [] as Array<{ readonly label: string; readonly input: unknown }>,
  aborted: 0,
  /** How the next tries end; none left, the try waits until it is stopped. */
  tries: [] as Array<unknown>,
}));

vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() =>
    new Map([[here, { environment: { capabilities: { mcpServerAccess: true } } }]])) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { readonly label: string }) =>
    async (
      { input }: { readonly input: unknown },
      call?: { readonly signal?: AbortSignal },
    ): Promise<unknown> => {
      const label = command.label.split(":").at(-1)!;
      server.calls.push({ label, input });
      if (label !== "mcp-server-try") return AsyncResult.success({});
      const result = server.tries.shift();
      if (result !== undefined) return AsyncResult.success(result);
      return new Promise((resolve) =>
        call?.signal?.addEventListener("abort", () => {
          server.aborted += 1;
          resolve(AsyncResult.success({ outcome: "answered", tools: 1 }));
        }),
      );
    }) as never,
}));

function Host(props: {
  readonly configs?: Readonly<Record<string, McpServerConfig>>;
  readonly edit?: string;
  /** Names whose choice of bots outlived their server, where servers are added for everyone. */
  readonly kept?: ReadonlyArray<string>;
}) {
  const configs = props.configs ?? {};
  const { add, dialog, edit } = useMcpServerDialog({
    environmentId: here,
    configs,
    addedFor: props.kept === undefined ? "no-one" : "everyone",
    keptAccess: Object.fromEntries(
      (props.kept ?? []).map((name) => [name, { bots: [], withoutBot: true }]),
    ),
  });
  const { edit: name } = props;
  return (
    <>
      <button
        type="button"
        onClick={() => (name === undefined ? add() : edit(name, configs[name]!))}
      >
        Open
      </button>
      {dialog}
    </>
  );
}

const start = async (...tries: ReadonlyArray<unknown>) => {
  server.calls = [];
  server.aborted = 0;
  server.tries = [...tries];
};
const press = (name: string) => page.getByRole("button", { name, exact: true }).click();
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const calls = (label: string) =>
  server.calls.filter((call) => call.label === label).map((call) => call.input);

it("tries a server, then adds it for nobody", async () => {
  await start({ outcome: "answered", tools: 12 });
  await using _ = await render(<Host />);
  await press("Open");
  await field("Name").fill("Base clients");
  await field("Address").fill("https://mcp.example/mcp");
  await page.getByLabelText("Key, if it asks for one").fill("secret");
  await press("Try");
  await expect.element(page.getByText("It answers, with 12 tools")).toBeVisible();
  const transport = {
    type: "http",
    url: "https://mcp.example/mcp",
    headers: [{ name: "Authorization", value: "Bearer secret", sensitive: true }],
  };
  expect(calls("mcp-server-try")).toEqual([{ transport }]);
  expect(calls("update-settings")).toEqual([]);

  await press("Add");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(calls("update-settings")).toEqual([
    {
      patch: {
        mcpServers: {
          "base-clients": {
            enabled: true,
            transport,
            label: "Base clients",
            access: { bots: [], withoutBot: false },
          },
        },
      },
    },
  ]);
});

it("says a server added under a known name goes to the bots chosen for it", async () => {
  await start({ outcome: "answered", tools: 1 });
  await using _ = await render(<Host kept={["base"]} />);
  await press("Open");
  await field("Address").fill("https://mcp.example/mcp");
  await field("Name").fill("Base two");
  await expect.element(page.getByText("Only the bots you chose get it.")).not.toBeInTheDocument();
  await field("Name").fill("Base");
  await expect.element(page.getByText("Only the bots you chose get it.")).toBeVisible();
  await press("Try");
  await press("Add");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  // The environment gives it its bots back: the form sends no choice.
  expect(calls("update-settings")).toEqual([
    {
      patch: {
        mcpServers: {
          base: {
            enabled: true,
            transport: { type: "http", url: "https://mcp.example/mcp", headers: [] },
            label: "Base",
          },
        },
      },
    },
  ]);
});

it("asks for a new try once the address changes, and can add one that failed", async () => {
  await start({ outcome: "answered", tools: 1 }, { outcome: "failed", reason: "unreachable" });
  await using _ = await render(<Host />);
  await press("Open");
  await field("Name").fill("Base");
  await field("Address").fill("https://mcp.example/mcp");
  await press("Try");
  await expect.element(page.getByText("It answers, with 1 tool")).toBeVisible();
  await field("Address").fill("https://down.example/mcp");
  await expect.element(page.getByText("It answers, with 1 tool")).not.toBeInTheDocument();
  await press("Try");
  await expect.element(page.getByText("Nothing answers at this address.")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  expect(calls("update-settings")).toEqual([]);
  await press("Add anyway");
  await vi.waitFor(() => expect(calls("update-settings")).toHaveLength(1));
});

it.each([
  ["Cancel", () => press("Cancel")],
  ["Escape", () => userEvent.keyboard("{Escape}")],
] as const)("stops a command it tries when the window closes with %s", async (_name, close) => {
  await start();
  await using _ = await render(<Host />);
  await press("Open");
  await field("Name").fill("Files");
  await page.getByRole("button", { name: "Command", exact: true }).click();
  await field("Command").fill("files-mcp");
  await press("Try");
  await expect.element(page.getByText(/The command runs on the computer/)).toBeVisible();
  expect(server.aborted).toBe(0);
  await close();
  await vi.waitFor(() => expect(server.aborted).toBe(1));
  expect(calls("update-settings")).toEqual([]);
});

it("renames a saved server without a try, and never sends back what it hides", async () => {
  await start();
  const saved: McpServerConfig = {
    enabled: true,
    transport: {
      type: "http",
      url: "https://mcp.example/•••",
      headers: [{ name: "Authorization", value: "", sensitive: true, valueRedacted: true }],
    },
  };
  await using _ = await render(<Host configs={{ base: saved }} edit="base" />);
  await press("Open");
  await field("Name").fill("Base clients");
  await press("Save");
  await vi.waitFor(() =>
    expect(calls("update-settings")).toEqual([
      { patch: { mcpServers: { base: { ...saved, label: "Base clients" } } } },
    ]),
  );
  expect(calls("mcp-server-try")).toEqual([]);
});
