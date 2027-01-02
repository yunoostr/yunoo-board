import {
  BOT_OWNERS_FOLDER_ERROR_CODE,
  BOTS_SIGN_IN_ERROR_CODES,
  THREAD_GIVEN_SUMMARY,
} from "@yunoo/contracts";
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
  expect(notificationSummary(THREAD_GIVEN_SUMMARY, french)).toBe("traduit");
  expect(notificationSummary("Build finished", french)).toBe("Build finished");
});

it("names the agent the bots must be signed in to, and how", () => {
  expect(
    providerFailureMessage({ code: BOTS_SIGN_IN_ERROR_CODES.codex, message: "from the server" }),
  ).toBe(
    "With protection, bots use their own sign-in to Codex. It is missing or has expired, so this bot can't work. Run yunoo protect login codex on the machine Yunoo runs on, then send your message again.",
  );
});
