import { DEFAULT_SERVER_SETTINGS, type ServerConfig } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { hidesComposio } from "./useAvailableSettingsSearchItems";

const reported = (appsEnabled: boolean, composioKey = true) => ({
  serverConfig: {
    settings: { ...DEFAULT_SERVER_SETTINGS, appsEnabled },
    environment: { capabilities: { composioKey } },
  } as ServerConfig,
});
const loading = { serverConfig: null };

it("hides the Composio page only once every environment said its apps are off", () => {
  expect(hidesComposio([reported(false), reported(true, false)])).toBe(true);
  expect(hidesComposio([reported(false), reported(true)])).toBe(false);
  expect(hidesComposio([reported(false), loading])).toBe(false);
  // The list is empty for a moment as the app opens on this page.
  expect(hidesComposio([])).toBe(false);
});
