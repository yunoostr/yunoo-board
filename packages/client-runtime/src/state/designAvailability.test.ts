import { DEFAULT_SERVER_SETTINGS, ServerSettings, type ServerConfig } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { designAvailability } from "./designAvailability.ts";

const decodeSettings = Schema.decodeSync(ServerSettings);

const serverWith = (design: boolean | undefined, settings: ServerSettings) =>
  ({
    environment: { capabilities: design === undefined ? {} : { design } },
    settings,
  }) as Pick<ServerConfig, "environment" | "settings">;

it("is on where nobody touched the setting, and off where someone turned it off", () => {
  expect(designAvailability(serverWith(true, DEFAULT_SERVER_SETTINGS))).toBe("on");
  const off = { ...DEFAULT_SERVER_SETTINGS, designEnabled: false };
  expect(designAvailability(serverWith(true, off))).toBe("off");
});

it("is not offered by a server from before Design, which says nothing of the setting", () => {
  // Read here, a setting that is not there takes the default of this version.
  const { designEnabled } = decodeSettings({});
  expect(designEnabled).toBe(true);
  const settings = { ...DEFAULT_SERVER_SETTINGS, designEnabled };
  expect(designAvailability(serverWith(undefined, settings))).toBe("unsupported");
});
