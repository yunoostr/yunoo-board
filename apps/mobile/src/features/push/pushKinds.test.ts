import { EnvironmentId, type PushKinds } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { sendPushKinds, withKind } from "./pushKinds";

const WORKSHOP = EnvironmentId.make("workshop");
const LAPTOP = EnvironmentId.make("laptop");
const BOTH: PushKinds = ["decision", "pull-request-ready"];

describe("withKind", () => {
  it("turns a kind off and back on, keeping the listed order", () => {
    expect(withKind(BOTH, "pull-request-ready", false)).toEqual(["decision"]);
    expect(withKind(["decision"], "pull-request-ready", true)).toEqual(BOTH);
    expect(withKind(["pull-request-ready"], "decision", true)).toEqual(BOTH);
    expect(withKind(["decision"], "decision", false)).toEqual([]);
  });
});

describe("sendPushKinds", () => {
  function setup(refusing: ReadonlyArray<EnvironmentId>) {
    const sent: Array<{ environmentId: EnvironmentId; kinds: PushKinds }> = [];
    const change = {
      kinds: ["decision"] satisfies PushKinds,
      previous: BOTH,
      environmentIds: [WORKSHOP, LAPTOP],
      send: async (environmentId: EnvironmentId, kinds: PushKinds) => {
        sent.push({ environmentId, kinds });
        return !refusing.includes(environmentId);
      },
    };
    return { sent, change };
  }

  it("sends the choice to every environment", async () => {
    const { sent, change } = setup([]);
    expect(await sendPushKinds(change)).toBe(true);
    expect(sent).toEqual([
      { environmentId: WORKSHOP, kinds: ["decision"] },
      { environmentId: LAPTOP, kinds: ["decision"] },
    ]);
  });

  it("is done with no environment to ask", async () => {
    const { change } = setup([]);
    expect(await sendPushKinds({ ...change, environmentIds: [] })).toBe(true);
  });

  it("gives the previous choice back to the environments that accepted when one refuses", async () => {
    const { sent, change } = setup([LAPTOP]);
    expect(await sendPushKinds(change)).toBe(false);
    expect(sent.slice(2)).toEqual([{ environmentId: WORKSHOP, kinds: BOTH }]);
  });

  it("counts a send that throws as a refusal", async () => {
    const { change } = setup([]);
    const throwing = {
      ...change,
      send: async (environmentId: EnvironmentId) => {
        if (environmentId === LAPTOP) throw new Error("socket closed");
        return true;
      },
    };
    expect(await sendPushKinds(throwing)).toBe(false);
  });
});
