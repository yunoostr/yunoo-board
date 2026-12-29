import { EnvironmentId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

const at = vi.hoisted(() => ({ names: [] as ReadonlyArray<string>, chosen: [] as Array<unknown> }));
const environments = () =>
  at.names.map((name) => ({
    environmentId: EnvironmentId.make(name),
    label: name,
    displayUrl: null,
    entry: { target: { _tag: "PrimaryConnectionTarget" } },
    connection: { phase: "connected" },
    serverConfig: null,
  }));
vi.mock(import("./useRenderedSettingsPathname"), () => ({
  useRenderedSettingsPathname: () => "/settings/app-protection",
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({ isReady: true, environments: environments() })) as never,
}));
vi.mock(import("./SettingsScopeContext"), async (original) => ({
  ...(await original()),
  useOptionalSettingsScope: (() => ({
    // A project chosen on another page, on the first environment alone.
    search: { project: "site", machine: at.names[0] },
    scope: { kind: "checkout", environmentId: at.names[0] },
    groups: [],
    singleEnvironment: true,
    selectScope: (next: unknown) => void at.chosen.push(next),
  })) as never,
}));

import { SettingsScopeSentence } from "./SettingsScopeSentence";

it("offers only the environments for App protection, whatever project was chosen before", async () => {
  at.names = ["atelier", "vps-atelier"];
  await using screen = await render(<SettingsScopeSentence />);
  await expect.element(screen.getByText("Settings for")).toBeVisible();
  expect(screen.getByRole("button").elements()).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Environment scope" }));
  await userEvent.click(page.getByText("vps-atelier"));
  expect(at.chosen).toEqual([{ machine: "vps-atelier" }]);
});

it("offers nothing to choose with one environment", async () => {
  at.names = ["atelier"];
  await using screen = await render(<SettingsScopeSentence />);
  await expect.element(screen.getByText("Settings for")).not.toBeInTheDocument();
});
