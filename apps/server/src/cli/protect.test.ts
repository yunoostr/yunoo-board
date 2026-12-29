import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderDriverKind } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NetService from "@yunoo/shared/Net";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";

import { cli } from "../binCli.ts";
import { OFFERED_AT_INSTALL, usedBy } from "./protect.ts";

const layer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  TestConsole.layer,
);
const said = (args: ReadonlyArray<string>) =>
  Command.runWith(cli, { version: "0.0.0" })(args).pipe(
    Effect.andThen(TestConsole.logLines),
    Effect.map((lines) => lines.join("\n")),
  );

describe("yunoo protect", () => {
  it.effect("tells the installer it can be offered, on one line of its help", () =>
    said(["protect", "--help"]).pipe(
      Effect.map((help) => assert.include(help, OFFERED_AT_INSTALL)),
      Effect.provide(layer),
    ),
  );

  it.effect("says in its status that it runs on Linux only", () =>
    said(["protect", "status"]).pipe(
      Effect.map((out) => assert.include(out, "Protection runs on Linux only for now")),
      Effect.provideService(HostProcess.Platform, "darwin"),
      Effect.provide(layer),
    ),
  );

  it("names the bots an agent is for only when it isn't for all of them", () => {
    const claude = (name: string) => ({ name, driver: ProviderDriverKind.make("claudeAgent") });
    const codex = (name: string) => ({ name, driver: ProviderDriverKind.make("codex") });
    assert.equal(usedBy("codex", undefined), "");
    assert.equal(usedBy("codex", []), "");
    assert.equal(usedBy("claude", [claude("A")]), "");
    assert.equal(usedBy("codex", [claude("A")]), "none of your bots uses it");
    assert.equal(usedBy("codex", [claude("A"), codex("B")]), "only B uses it");
    assert.equal(
      usedBy("codex", [claude("A"), codex("Milo"), codex("Kiki")]),
      "only Milo and Kiki use it",
    );
    assert.equal(
      usedBy("codex", [claude("A"), ...["B", "C", "D", "E", "F"].map(codex)]),
      "only B, C, D and 2 more use it",
    );
  });
});
