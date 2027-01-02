import { WS_METHODS } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  hasOnlyDemo,
  isAnsweredHere,
  isHiddenInDemo,
  isLeftOutOfList,
  takesAttachments,
} from "./demo.logic";

const demo = { environmentId: "yunoo-demo", isEnabled: true };
const machine = { environmentId: "studio", isEnabled: true };

describe("what the demo hides", () => {
  it("hides a page the demo has nothing to show on, and only there", () => {
    expect(isHiddenInDemo("yunoo-demo", "ThreadTerminal")).toBe(true);
    expect(isHiddenInDemo("yunoo-demo", "PullRequests")).toBe(false);
    expect(isHiddenInDemo("studio", "ThreadTerminal")).toBe(false);
  });

  it("brings every page back in the lists beside one real machine", () => {
    expect(hasOnlyDemo([demo])).toBe(true);
    expect(hasOnlyDemo([demo, { ...machine, isEnabled: false }])).toBe(true);
    expect(hasOnlyDemo([demo, machine])).toBe(false);
    expect(hasOnlyDemo([machine])).toBe(false);
    expect(hasOnlyDemo([])).toBe(false);
    expect(isLeftOutOfList(true, "SettingsUsage")).toBe(true);
    expect(isLeftOutOfList(true, "ListAutomations")).toBe(false);
    expect(isLeftOutOfList(false, "SettingsUsage")).toBe(false);
  });

  it("leaves out only what the demo does not answer", () => {
    expect(isAnsweredHere("yunoo-demo", WS_METHODS.serverUpdateSettings)).toBe(false);
    expect(isAnsweredHere("yunoo-demo", WS_METHODS.pullRequestsRunAction)).toBe(true);
    expect(isAnsweredHere("studio", WS_METHODS.serverUpdateSettings)).toBe(true);
  });

  it("takes photos and files everywhere else", () => {
    expect(takesAttachments("yunoo-demo")).toBe(false);
    expect(takesAttachments("studio")).toBe(true);
  });
});
