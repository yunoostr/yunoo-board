import { assert, describe, it } from "@effect/vitest";

import {
  YUNOO_BROWSER_TOOL_INSTRUCTIONS,
  YUNOO_DEVICE_TOOL_INSTRUCTIONS,
  YUNOO_ORCHESTRATION_INSTRUCTIONS,
  yunooAcpPromptWithInstructions,
  yunooOrchestrationPrompt,
  yunooOrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("yunoo device instructions", () => {
  it.each([
    ["device", "## yunoo devices"],
    ["browser", "## yunoo browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        yunooOrchestrationPrompt({
          prompt: "Check the login screen.",
          hasYunooMcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device" ? YUNOO_DEVICE_TOOL_INSTRUCTIONS : YUNOO_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        yunooOrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(yunooOrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(yunooOrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, YUNOO_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      yunooOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasYunooMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), YUNOO_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasYunooMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = yunooAcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = yunooAcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## yunoo browser"), hasBrowserTools);
      assert.equal(
        yunooAcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        yunooAcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## yunoo browser",
      );
    }
    assert.include(withDevices, YUNOO_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      yunooAcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(yunooAcpPromptWithInstructions({ prompt: "Hi.", state }), "## yunoo devices");
    const withProxy = yunooAcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(yunooAcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });
});
