import { expect, it } from "vite-plus/test";

import { threadHeaderSubtitle } from "./thread-header-subtitle";

const base = {
  statusLabel: null,
  hasBot: true,
  needsDecision: false,
  waitingLabel: "Waiting for your decision",
  issueKey: "COU-859",
  threadTitle: "Date picker",
  projectTitle: "shop",
  environmentLabel: "workshop",
  showEnvironment: false,
  originLabel: null,
};

it("names the ticket and the task of a bot's thread", () => {
  expect(threadHeaderSubtitle(base)).toBe("COU-859 · Date picker");
  expect(threadHeaderSubtitle({ ...base, issueKey: undefined })).toBe("Date picker");
});

it("says the thread waits for a decision, and goes back to the task after", () => {
  expect(threadHeaderSubtitle({ ...base, needsDecision: true })).toBe("Waiting for your decision");
  expect(threadHeaderSubtitle({ ...base, needsDecision: false })).toBe("COU-859 · Date picker");
});

it("reads a thread whose bot is gone as a thread with no bot", () => {
  expect(threadHeaderSubtitle({ ...base, hasBot: false, needsDecision: true })).toBe("shop");
});

it("names the environment only when several are linked", () => {
  const noBot = { ...base, hasBot: false };
  expect(threadHeaderSubtitle(noBot)).toBe("shop");
  expect(threadHeaderSubtitle({ ...noBot, showEnvironment: true })).toBe("shop · workshop");
  expect(threadHeaderSubtitle({ ...noBot, showEnvironment: true, originLabel: "From Mac" })).toBe(
    "shop · workshop · From Mac",
  );
});

it("puts a transient status before everything else", () => {
  expect(threadHeaderSubtitle({ ...base, statusLabel: "Reconnecting…", needsDecision: true })).toBe(
    "Reconnecting…",
  );
  expect(threadHeaderSubtitle({ ...base, hasBot: false, statusLabel: "Syncing…" })).toBe(
    "Syncing…",
  );
});

it("names the bot's role on the bot's chat, after a decision it waits for", () => {
  expect(threadHeaderSubtitle({ ...base, botRole: "Team lead" })).toBe("Team lead");
  expect(threadHeaderSubtitle({ ...base, botRole: "" })).toBe("COU-859 · Date picker");
  expect(threadHeaderSubtitle({ ...base, botRole: "Team lead", needsDecision: true })).toBe(
    "Waiting for your decision",
  );
});
