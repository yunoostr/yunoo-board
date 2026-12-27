// A project whose repository was renamed at its host: its checkout still has the old name, the host
// redirects it, and what is in it has one address everywhere.
import { assert, it } from "@effect/vitest";
import { SourceControlProviderKind } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { causeOf } from "../automations/stepFailures.ts";
import {
  answers,
  clientOf,
  type Host,
  hostedForge,
  HOSTS,
  projectId,
} from "./testing/hostedForge.ts";

const CASES = HOSTS.map((host) => ({ host, name: host.kind }));

/** `me/app` is `me/renamed` now, and its item 9 went to another repository. */
const renamed = (host: Host) =>
  answers(host, (below) => {
    const moved = /^\/(issues|pulls)\/9$/u.exec(below);
    return moved === null ? `/repos/me/renamed${below}` : `/repos/private/vault/${moved[1]}/3`;
  });
const addressOf = (host: Host, what: "issues" | "pulls", key: number) =>
  `https://${host.host}${host.address[what].replace("me/app", "me/renamed")}${key}`;

it.effect.each(CASES)("gives an issue one address, listed or read: $name", ({ host }) =>
  Effect.gen(function* () {
    const { forge } = yield* hostedForge(host, clientOf(renamed(host)));
    const url = addressOf(host, "issues", 8);
    const [listed] = yield* forge.issues.list({ project: projectId, state: "open" });
    assert.strictEqual(listed?.url, url);
    const asked = `https://${host.host}${host.address.issues}8`;
    assert.strictEqual((yield* forge.issues.read({ project: projectId, url: asked })).url, url);
    assert.strictEqual((yield* forge.issues.read({ project: projectId, url })).url, url);
  }),
);

it.effect.each(CASES)("gives a pull request one address, listed or read: $name", ({ host }) =>
  Effect.gen(function* () {
    const { forge, sourceControl } = yield* hostedForge(host, clientOf(renamed(host)));
    const url = addressOf(host, "pulls", 8);
    const [listed] = yield* forge.pullRequests.list({ project: projectId, state: "open" });
    assert.strictEqual(listed?.url, url);
    const asked = `https://${host.host}${host.address.pulls}8`;
    const address = { project: projectId, url: asked };
    assert.strictEqual((yield* forge.pullRequests.read(address)).url, url);
    assert.strictEqual((yield* forge.pullRequests.read({ ...address, url })).url, url);

    const checkout = {
      cwd: "/home/me/app",
      context: {
        provider: {
          kind: SourceControlProviderKind.make(host.kind),
          name: host.kind,
          baseUrl: `https://${host.host}`,
        },
        remoteName: "origin",
        remoteUrl: `https://${host.host}/me/app.git`,
      },
    };
    // The checkout knows its repository by the old name, which is how its branches are matched.
    const known = {
      url,
      askedUrl: asked,
      isCrossRepository: false,
      headRepositoryNameWithOwner: "me/app",
    };
    assert.deepInclude(
      yield* sourceControl.getChangeRequest({ ...checkout, reference: "8" }),
      known,
    );
    const [found] = yield* sourceControl.listChangeRequests({
      ...checkout,
      headSelector: "fix",
      state: "open",
    });
    assert.deepInclude(found, known);
  }),
);

it.effect.each(CASES)("knows the project's own items by either name: $name", ({ host }) =>
  Effect.gen(function* () {
    // Another project was cloned since, by the new name.
    const { forge } = yield* hostedForge(host, clientOf(renamed(host)), ["me/renamed"]);
    for (const [items, what] of [
      [forge.issues, "issues"],
      [forge.pullRequests, "pulls"],
    ] as const) {
      const isOwn = (url: string) => items.owns({ project: projectId, url });
      assert.isTrue(yield* isOwn(`https://${host.host}${host.address[what]}8`));
      assert.isTrue(yield* isOwn(addressOf(host, what, 8)));
      const elsewhere = host.address[what].replace("me/app", "private/vault");
      assert.isFalse(yield* isOwn(`https://${host.host}${elsewhere}3`));
    }
  }),
);

it.effect.each(CASES)("does not take an outage for another project: $name", ({ host }) =>
  Effect.gen(function* () {
    const { forge } = yield* hostedForge(
      host,
      clientOf((path) => (path.endsWith("/repos/me/app") ? { status: 503 } : renamed(host)(path))),
    );
    for (const [items, what] of [
      [forge.issues, "issues"],
      [forge.pullRequests, "pulls"],
    ] as const) {
      const error = yield* Effect.flip(
        items.owns({ project: projectId, url: addressOf(host, what, 8) }),
      );
      assert.strictEqual(causeOf(error).service, host.kind);
    }
  }),
);
