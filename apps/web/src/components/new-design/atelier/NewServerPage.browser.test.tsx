import {
  type Bot,
  BotId,
  EnvironmentId,
  type McpGatewayServer,
  McpServerAccessError,
  type McpServerConfig,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { NewDesignFrame } from "../../../../test/newDesignFrame";
import { render } from "../../../../test/render";
import { NewServerPage } from "./NewServerPage";
import type { AtelierServersView } from "../../atelier/servers/useAtelierServers";

const here = EnvironmentId.make("here");
const since = "2026-01-01T00:00:00.000Z";
const bot = (id: string, name: string) =>
  ({
    id: BotId.make(id),
    name,
    role: `Role of ${name}`,
    createdAt: since,
    skills: [],
    picture: { kind: "face" },
  }) as unknown as Bot;
const bots = [bot("lea", "Lea"), bot("hugo", "Hugo")];

const state = vi.hoisted(() => ({
  view: null as unknown,
  calls: [] as Array<unknown>,
  refusal: null as string | null,
}));

vi.mock(import("../../atelier/AtelierEnvironment"), async (original) => ({
  ...(await original()),
  useAtelierEnvironment: () => ({ environmentId: here, connected: [] }),
}));
vi.mock(import("../../atelier/servers/useAtelierServers"), async (original) => ({
  ...(await original()),
  useAtelierServers: () => state.view as AtelierServersView,
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useBotsOf: () => ({ environmentId: here, bots, loaded: true }),
  useBotLayouts: (() => []) as never,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() => new Map()) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() =>
    async ({ input }: { readonly input: unknown }) => {
      state.calls.push(input);
      return state.refusal === null
        ? AsyncResult.success(undefined)
        : AsyncResult.failure(
            Cause.fail(
              new McpServerAccessError({ reason: state.refusal as McpServerAccessError["reason"] }),
            ),
          );
    }) as never,
}));

const show = async (
  config: Partial<McpServerConfig>,
  options: { readonly status?: Partial<McpGatewayServer>; readonly canEdit?: boolean } = {},
) => {
  state.calls = [];
  state.refusal = null;
  const full = {
    enabled: true,
    label: "Base clients",
    transport: { type: "http", url: "https://mcp.example/•••", headers: [] },
    ...config,
  } as McpServerConfig;
  state.view = {
    known: true,
    loaded: true,
    configs: { base: full },
    servers: [
      {
        name: "base",
        label: "Base clients",
        config: full,
        status: options.status && { name: "base", summary: "", ...options.status },
      },
    ],
    checking: false,
    refreshing: false,
    refresh: () => {},
    gatewayOn: true,
    canEdit: options.canEdit ?? true,
    canAdd: true,
    managedBy: () => null,
  };
  await page.viewport(1440, 900);
  return render(
    <NewDesignFrame>
      <NewServerPage name="base" env={undefined} />
    </NewDesignFrame>,
  );
};
const press = (name: string) => page.getByRole("button", { name, exact: true }).click();

it("shows a server open to all, and keeps everyone checked when the owner starts choosing", async () => {
  await using _ = await show({}, { status: { signIn: "no-sign-in" } });
  await expect.element(page.getByText("All your bots and all your threads")).toBeVisible();
  await expect.element(page.getByText("https://mcp.example/•••")).toBeVisible();
  await press("Choose the bots");
  await page.getByRole("radio", { name: "Only the ones I check" }).click();
  for (const name of ["Lea", "Hugo", "Threads without a bot"]) {
    await expect.element(page.getByRole("checkbox", { name })).toBeChecked();
  }
  await page.getByRole("checkbox", { name: "Hugo" }).click();
  await press("Save");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(state.calls).toEqual([
    {
      server: "base",
      access: { bots: [{ id: "lea", since }], withoutBot: true },
      seen: null,
    },
  ]);
});

it("keeps the window open with the reason when the choice changed elsewhere", async () => {
  const access = { bots: [{ id: BotId.make("lea"), since }], withoutBot: false };
  await using _ = await show({ access }, { status: { signIn: "no-sign-in" } });
  await expect.element(page.getByText("Lea", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Hugo")).not.toBeInTheDocument();
  await expect.element(page.getByText("Threads without a bot")).not.toBeInTheDocument();
  await press("Choose the bots");
  state.refusal = "changed";
  await page.getByRole("checkbox", { name: "Hugo" }).click();
  await press("Save");
  await expect.element(page.getByText(/Someone changed this choice meanwhile/)).toBeVisible();
  expect(state.calls).toMatchObject([{ seen: access }]);
});

it("says when a server does not answer, a signed-in one included", async () => {
  await using _ = await show({}, { status: { signIn: "signed-in", silent: true } });
  await expect.element(page.getByText("Does not answer")).toBeVisible();
});

it("offers nothing to change to a session that may not", async () => {
  await using _ = await show({}, { status: { signIn: "no-sign-in" }, canEdit: false });
  await expect.element(page.getByText("All your bots and all your threads")).toBeVisible();
  for (const name of ["Choose the bots", "Try", "Edit", "Remove"]) {
    await expect.element(page.getByRole("button", { name, exact: true })).not.toBeInTheDocument();
  }
});
