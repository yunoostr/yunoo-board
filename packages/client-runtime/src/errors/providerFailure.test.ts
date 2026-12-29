import { BOT_OWNERS_FOLDER_ERROR_CODE } from "@yunoo/contracts";
import type { M } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import {
  notificationSummary,
  providerErrorTitle,
  providerFailureMessage,
} from "./providerFailure.ts";

it("says a refusal it knows by its code in the app's words, and any other as the server did", () => {
  const refused = { code: BOT_OWNERS_FOLDER_ERROR_CODE, message: "from the server" };
  const french = (() => "traduit") as unknown as M;
  expect(providerFailureMessage(refused)).toMatch(/^With protection, a bot works only/);
  expect(providerFailureMessage(refused, french)).toBe("traduit");
  expect(providerFailureMessage({ code: "other", message: "from the server" })).toBe(
    "from the server",
  );
  expect(providerFailureMessage({ message: "from the server" })).toBe("from the server");
});

it("translates the titles the server writes and keeps a provider's own words", () => {
  const french = (() => "traduit") as unknown as M;
  expect(providerErrorTitle("Provider error", french)).toBe("traduit");
  expect(providerErrorTitle(null)).toBe("Provider error");
  expect(providerErrorTitle("Quota exceeded for gpt", french)).toBe("Quota exceeded for gpt");
  expect(notificationSummary("Resumed thread")).toBe("Work resumed");
  expect(notificationSummary("Build finished", french)).toBe("Build finished");
});
