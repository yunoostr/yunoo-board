import { DEFAULT_SERVER_SETTINGS, type ServerConfig } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { hidesComposio, hidesSecrets, hidesVault } from "./useAvailableSettingsSearchItems";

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

it("hides the Secrets page only once every environment said it has no secret provider", () => {
  const flagged = (secretProviders: boolean) => ({
    serverConfig: { featureFlags: { secretProviders } } as ServerConfig,
  });
  expect(hidesSecrets([flagged(false), flagged(false)])).toBe(true);
  expect(hidesSecrets([flagged(false), flagged(true)])).toBe(false);
  expect(hidesSecrets([flagged(false), loading])).toBe(false);
  // The list is empty for a moment as the app opens on this page.
  expect(hidesSecrets([])).toBe(false);
});

it("hides the Vault page only once every environment said it keeps no keys", () => {
  const keeping = (botSecrets: boolean) => ({
    serverConfig: { environment: { capabilities: { botSecrets } } } as ServerConfig,
  });
  expect(hidesVault([keeping(false), keeping(false)])).toBe(true);
  expect(hidesVault([keeping(false), keeping(true)])).toBe(false);
  expect(hidesVault([keeping(false), loading])).toBe(false);
  // The list is empty for a moment as the app opens on this page.
  expect(hidesVault([])).toBe(false);
});
