import { EnvironmentId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { trackConnections, type ConnectionTrack } from "../../state/environment-unreachable.logic";
import {
  connectionTally,
  environmentRowStatus,
  showsEnvironmentScope,
} from "./environment-scope.logic";

const atelier = EnvironmentId.make("atelier");

describe("connectionTally", () => {
  it("counts the connected environments out of all linked", () => {
    const tally = connectionTally([
      { connectionState: "connected" },
      { connectionState: "reconnecting" },
    ]);
    expect(tally).toEqual({ connected: 1, total: 2 });
    expect(showsEnvironmentScope(tally)).toBe(true);
  });

  it("hides the choice with one environment", () => {
    expect(showsEnvironmentScope(connectionTally([{ connectionState: "connected" }]))).toBe(false);
  });
});

describe("environmentRowStatus", () => {
  it("reads a retry in flight as connecting, not unreachable", () => {
    expect(environmentRowStatus("reconnecting", false)).toBe("unreachable");
    expect(environmentRowStatus("reconnecting", true)).toBe("connecting");
    expect(environmentRowStatus("connected", true)).toBe("connected");
    expect(environmentRowStatus("unsupported", false)).toBe("unsupported");
  });
});

describe("trackConnections", () => {
  const step = (
    previous: ReadonlyMap<EnvironmentId, ConnectionTrack>,
    phase: "connected" | "reconnecting",
    now: number,
  ) => trackConnections(previous, new Map([[atelier, phase]]), now);

  it("stamps the moment an answering environment stops", () => {
    const up = step(new Map(), "connected", 1);
    const down = step(up, "reconnecting", 50);
    expect(down.get(atelier)).toEqual({ connected: false, since: 50, seenAt: 50 });
    expect(step(down, "reconnecting", 90).get(atelier)).toEqual({
      connected: false,
      since: 50,
      seenAt: 50,
    });
    expect(step(down, "connected", 99).get(atelier)).toEqual({ connected: true });
  });

  it("does not invent a drop time for one that never answered, only when it was first seen", () => {
    expect(step(new Map(), "reconnecting", 50).get(atelier)).toEqual({
      connected: false,
      since: null,
      seenAt: 50,
    });
  });
});
