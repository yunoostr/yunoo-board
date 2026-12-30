/** Invented protection states, for tests. */
import {
  BotId,
  type BotProtectionSetup,
  type BotProtectionState,
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
  BOTS_SIGN_IN_INSTANCE_IDS,
} from "@yunoo/contracts";

export const [hugo, juno, milo] = ["Hugo", "Juno", "Milo"].map((name) => ({
  id: BotId.make(name.toLowerCase()),
  name,
})) as [Named, Named, Named];
interface Named {
  readonly id: BotId;
  readonly name: string;
}

type SignIn = BotProtectionState["gitHub"]["signIn"];

/** Off, on a computer with a window for the password: Hugo and Juno on Claude, Milo on Codex. */
export const protection = ({
  setup,
  ...given
}: Partial<Omit<BotProtectionState, "setup">> & {
  readonly setup?: Partial<BotProtectionSetup>;
} = {}): BotProtectionState => ({
  isOn: false,
  since: null,
  setup: { turnOn: "window", command: "yunoo protect", step: null, failure: null, ...setup },
  agents: [
    {
      agent: "claude",
      signInInstanceId: BOTS_SIGN_IN_INSTANCE_IDS.claude,
      version: null,
      signIn: "unknown",
      bots: [hugo, juno],
    },
    {
      agent: "codex",
      signInInstanceId: BOTS_SIGN_IN_INSTANCE_IDS.codex,
      version: null,
      signIn: "unknown",
      bots: [milo],
    },
  ],
  gitHub: {
    signInInstanceId: BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
    signIn: "unknown",
    login: null,
  },
  blocked: [],
  leftOut: [],
  unread: [],
  ...given,
});

/** On, each sign-in connected unless said otherwise. */
export const signedIn = (given: {
  readonly claude?: SignIn;
  readonly codex?: SignIn;
  readonly gitHub?: SignIn;
}): BotProtectionState => {
  const off = protection();
  return {
    ...off,
    isOn: true,
    since: "2026-12-29T20:00:00.000Z",
    agents: off.agents.map((each) => ({
      ...each,
      version: "1.0.0",
      signIn: given[each.agent] ?? "connected",
    })),
    gitHub: { ...off.gitHub, signIn: given.gitHub ?? "connected" },
  };
};
