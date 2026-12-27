import type {
  AutomationGraph,
  AutomationProjectServices,
  AutomationTryResult,
  EnvironmentId,
} from "@yunoo/contracts";

/** What the person is asked to agree to: what a try showed of the version that runs. */
export interface Asked {
  readonly trial: AutomationTryResult;
  readonly graph: AutomationGraph;
  readonly version: number;
  /** The services of the projects its steps write on. */
  readonly services: AutomationProjectServices;
}

export interface Problem {
  readonly text: string;
  /** `send`: the same list can be sent again. `renew`: only a new one can. */
  readonly next: "send" | "renew";
  /** It was sent, and the server never said what came of it. */
  readonly mayHaveStarted?: boolean;
}

/** A list that was sent and may have run, with what is said of it. */
interface Doubt {
  readonly asked: Asked;
  readonly problem: Problem;
}
const doubts = new Map<string, Doubt>();

/**
 * The run an automation may have started, for as long as the app is open: once its page is left,
 * another list could still run it twice. Kept until the server says, or its owner was told and
 * asks for a new list.
 */
export const runDoubts = (environmentId: EnvironmentId, automationId: string) => {
  const key = `${environmentId}/${automationId}`;
  return {
    get: () => doubts.get(key),
    keep: (doubt: Doubt) => void doubts.set(key, doubt),
    /** Only the list that was answered: a newer one may be in doubt by now. */
    clear: (trial: AutomationTryResult | undefined) => {
      if (doubts.get(key)?.asked.trial === trial) doubts.delete(key);
    },
  };
};
