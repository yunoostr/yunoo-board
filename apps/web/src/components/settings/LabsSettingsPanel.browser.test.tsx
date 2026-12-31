import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { useNewDesign } from "../../hooks/useNewDesign";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "../../hooks/useSettings";
import { LabsSettingsPanel } from "./LabsSettingsPanel";
import { SettingsScopeProvider } from "./SettingsScopeContext";

function Design() {
  return <output>{useNewDesign() ? "new" : "current"}</output>;
}

it("keeps the design of this load when the setting changes, and offers a reload", async () => {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, newDesignEnabled: false });
  using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
  await using screen = await render(
    <SettingsScopeProvider search={{}} onChange={() => {}} deviceOnly>
      <Design />
      <LabsSettingsPanel />
    </SettingsScopeProvider>,
  );
  const setting = screen.getByRole("switch", { name: "New design" });
  const reload = screen.getByRole("button", { name: "Reload" });
  await expect.element(setting).not.toBeChecked();
  await expect.element(reload).not.toBeInTheDocument();

  await setting.click();
  await expect.element(setting).toBeChecked();
  await expect.element(reload).toBeVisible();
  await expect.element(screen.getByText("Applies after a reload.")).toBeVisible();
  await expect.element(screen.getByRole("status")).toHaveTextContent("current");

  await setting.click();
  await expect.element(reload).not.toBeInTheDocument();
});
