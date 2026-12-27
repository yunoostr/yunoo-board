// A project whose repository was renamed at its host: its checkout still has the old name, the host
// redirects it, and it stays the project's own by either name.
import { assert, it } from "@effect/vitest";
import { SourceControlProviderKind } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { causeOf, failureOf } from "../automations/stepFailures.ts";
import {
  answers,
  clientOf,
  type Host,
  hostedForge,
  HOSTS,
  projectId,
  TITLE,
} from "./testing/hostedForge.ts";
import * as WorkflowForge from "./WorkflowForge.ts";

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

it.effect("gives an issue it files the address the list gives it", () =>
  Effect.gen(function* () {
    const [host] = HOSTS;
    const at = renamed(host);
    const { forge } = yield* hostedForge(
      host,
      clientOf((path, method) => {
        const answer = at(path);
        if (method === "GET") return answer;
        return answer.location === undefined
          ? { status: 201, body: { number: 8 } }
          : { ...answer, status: 307 };
      }),
    );
    const filed = yield* forge.issues.create({ project: projectId, title: TITLE, labels: ["bug"] });
    const [listed] = yield* forge.issues.list({ project: projectId, state: "open" });
    // An automation knows what it filed by this address, and does not start on it again.
    assert.strictEqual(filed.url, addressOf(host, "issues", 8));
    assert.strictEqual(filed.url, listed?.url);
  }),
);

it.effect.each(CASES)(
  "keeps the address the checkout knows for a branch's pull request: $name",
  ({ host }) =>
    Effect.gen(function* () {
      const { sourceControl } = yield* hostedForge(host, clientOf(renamed(host)));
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
      // Threads were linked to it by this address, and are matched by it.
      const url = `https://${host.host}${host.address.pulls}8`;
      const read = yield* sourceControl.getChangeRequest({ ...checkout, reference: "8" });
      assert.strictEqual(read.url, url);
      const [listed] = yield* sourceControl.listChangeRequests({
        ...checkout,
        headSelector: "fix",
        state: "open",
      });
      assert.strictEqual(listed?.url, url);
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

it.effect.each(CASES)("tells a bot of the outage, not of another project: $name", ({ host }) =>
  Effect.gen(function* () {
    const { forge } = yield* hostedForge(
      host,
      clientOf((path) => (path.endsWith("/repos/me/app") ? { status: 503 } : renamed(host)(path))),
    );
    const { issues, pullRequests } = WorkflowForge.readingOwn(forge);
    const at = (what: "issues" | "pulls") => ({
      project: projectId,
      url: `https://${host.host}${host.address[what]}8`,
    });
    for (const error of [
      yield* Effect.flip(issues.read(at("issues"))),
      yield* Effect.flip(pullRequests.read(at("pulls"))),
    ]) {
      const { reason, failure } = failureOf(error);
      assert.strictEqual(failure.code, "unavailable");
      assert.notInclude(reason, "renamed");
    }
  }),
);

it.effect.each(
  CASES.flatMap(({ host, name }) =>
    (
      [
        [401, "disconnected"],
        [429, "waiting"],
      ] as const
    ).map(([status, code]) => ({ host, status, code, name: `${name} ${code}` })),
  ),
)("tells a bot why an issue could not be checked: $name", ({ host, status, code }) =>
  Effect.gen(function* () {
    const { forge } = yield* hostedForge(
      host,
      clientOf((path) => (path.endsWith("/repos/me/app") ? { status } : renamed(host)(path))),
    );
    const url = `https://${host.host}${host.address.issues}8`;
    const error = yield* Effect.flip(
      WorkflowForge.readingOwn(forge).issues.read({ project: projectId, url }),
    );
    const { reason, failure } = failureOf(error);
    assert.strictEqual(failure.code, code);
    assert.notInclude(reason, "renamed");
  }),
);
