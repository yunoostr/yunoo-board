import {
  type AppAccount,
  type Bot,
  BotId,
  type BotProtectionState,
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
  BOTS_SIGN_IN_INSTANCE_IDS,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botsBeyondTheirApps, botsConnections, isMissing } from "./botProtection.ts";

const hugo = { id: BotId.make("hugo"), name: "Hugo" };
const milo = { id: BotId.make("milo"), name: "Milo" };

const state = (
  given: Partial<BotProtectionState>,
  claude: Partial<BotProtectionState["agents"][number]> = {},
): BotProtectionState => ({
  isOn: true,
  since: null,
  setup: { turnOn: "window", command: "yunoo protect", step: null, failure: null },
  agents: [
    {
      agent: "claude",
      signInInstanceId: BOTS_SIGN_IN_INSTANCE_IDS.claude,
      version: "2.0.0",
      signIn: "notConnected",
      bots: [hugo],
      ...claude,
    },
    {
      agent: "codex",
      signInInstanceId: BOTS_SIGN_IN_INSTANCE_IDS.codex,
      version: "1.0.0",
      signIn: "notConnected",
      bots: [],
    },
  ],
  gitHub: {
    signInInstanceId: BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
    signIn: "connected",
    login: "acme",
  },
  blocked: [],
  leftOut: [],
  unread: [],
  ...given,
});

describe("botsConnections", () => {
  it("asks only for the agents a bot runs on, and for GitHub", () => {
    expect(botsConnections(state({})).map(({ id, signIn }) => [id, signIn])).toEqual([
      ["claude", "notConnected"],
      ["gitHub", "connected"],
    ]);
  });

  it("tells an agent the bots don't have from one that isn't signed in", () => {
    const [on] = botsConnections(state({}, { version: null, signIn: "unknown" }));
    expect(on?.signIn).toBe("absent");
    // Off, turning protection on is what installs it.
    const [off] = botsConnections(state({ isOn: false }, { version: null, signIn: "unknown" }));
    expect(off?.signIn).toBe("unknown");
  });

  it.each([
    ["notConnected", true],
    ["expired", true],
    ["connected", false],
    ["checking", false],
    ["unknown", false],
  ] as const)("a sign-in that is %s is missing: %s", (signIn, missing) => {
    const [claude] = botsConnections(state({}, { signIn }));
    expect(claude !== undefined && isMissing(claude)).toBe(missing);
  });
});

describe("botsBeyondTheirApps", () => {
  const bot = (given: typeof hugo, permissions: string) =>
    ({ ...given, permissions }) as unknown as Bot;
  const account = (...bots: ReadonlyArray<BotId>) =>
    ({ id: "1", app: "gmail", bots: bots.map((id) => ({ id })) }) as unknown as AppAccount;

  it("names the bots in full access that have the app, once each", () => {
    expect(
      botsBeyondTheirApps(
        [account(hugo.id), account(hugo.id, milo.id)],
        [bot(hugo, "full-access"), bot(milo, "auto-accept-edits")],
      ).map(({ name }) => name),
    ).toEqual(["Hugo"]);
  });

  it("names none when the app is given to no bot in full access", () => {
    expect(botsBeyondTheirApps([account(milo.id)], [bot(hugo, "full-access")])).toEqual([]);
    expect(botsBeyondTheirApps([], [bot(hugo, "full-access")])).toEqual([]);
  });
});
