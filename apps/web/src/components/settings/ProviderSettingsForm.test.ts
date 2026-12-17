import { describe, expect, it } from "vite-plus/test";
import {
  makeProviderSettingsSchema,
  ProviderDriverKind,
  SettingsSecretValue,
  TrimmedString,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";

import { mFallback } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { providerClients } from "./providerDriverMeta";
import {
  deriveProviderSettingsFields,
  nextProviderConfigWithFieldValue,
  reconcileRowsDraft,
  rejectionText,
  seedRowsDraft,
} from "./ProviderSettingsForm";

describe("ProviderSettingsForm helpers", () => {
  it("keeps every masked field as a stored secret and offers a reference only where typed so", () => {
    const settingsSchema = makeProviderSettingsSchema({
      token: TrimmedString.pipe(
        Schema.annotateKey({ providerSettingsForm: { control: "password" } }),
      ),
      apiKey: SettingsSecretValue,
    });

    expect(
      deriveProviderSettingsFields({ settingsSchema }).map(
        ({ key, secret, acceptsSecretReference }) => ({ key, secret, acceptsSecretReference }),
      ),
    ).toEqual([
      { key: "token", secret: true, acceptsSecretReference: undefined },
      { key: "apiKey", secret: true, acceptsSecretReference: true },
    ]);
  });

  it("preserves unknown config keys while omitting empty configurable fields", () => {
    const opencode = providerClients.get(ProviderDriverKind.make("opencode"));
    expect(opencode).toBeDefined();

    const serverUrl = deriveProviderSettingsFields(opencode!).find(
      (field) => field.key === "serverUrl",
    );
    expect(serverUrl).toBeDefined();

    const next = nextProviderConfigWithFieldValue(
      { forkOwned: 1, serverUrl: "http://127.0.0.1:4096" },
      serverUrl!,
      "",
    );

    expect(next).toEqual({ forkOwned: 1 });
  });

  it("does not store a text value its field's schema rejects", () => {
    const claude = providerClients.get(ProviderDriverKind.make("claudeAgent"));
    expect(claude).toBeDefined();
    const autoCompactWindow = deriveProviderSettingsFields(claude!).find(
      (field) => field.key === "autoCompactWindow",
    );
    expect(autoCompactWindow).toBeDefined();

    for (const invalid of ["300k", "50000"]) {
      expect(
        nextProviderConfigWithFieldValue({ launchArgs: "--x" }, autoCompactWindow!, invalid),
      ).toEqual({ launchArgs: "--x" });
    }
    expect(
      nextProviderConfigWithFieldValue({ launchArgs: "--x" }, autoCompactWindow!, "300000"),
    ).toEqual({ launchArgs: "--x", autoCompactWindow: "300000" });
  });
});

describe("launch argument rejection", () => {
  const launchArgs = () => {
    const omp = providerClients.get(ProviderDriverKind.make("omp"));
    expect(omp).toBeDefined();
    return deriveProviderSettingsFields(omp!).find((field) => field.key === "launchArgs")!;
  };

  it("carries the message of the filter that refused the value", () => {
    expect(launchArgs().rejection?.("--yolo")).toContain("Yunoo manages --yolo for OhMyPi.");
    expect(rejectionText(launchArgs().rejection?.("--yolo"), m)).toBe(
      "Yunoo manages --yolo for OhMyPi.",
    );
  });

  it("translates the managed-flag message through the resolver, not just echoes it", () => {
    // A resolver that changes every message it resolves: the identity `m` cannot tell whether
    // the regex matched the text the server sends.
    const translating = ((message, values) =>
      `[fr] ${mFallback(message, values)}`) as MessageResolver;
    expect(rejectionText(launchArgs().rejection?.("--yolo"), translating)).toBe(
      "[fr] Yunoo manages --yolo for OhMyPi.",
    );
    // Any other filter message shows as authored.
    expect(rejectionText("Some other filter message.", translating)).toBe(
      "Some other filter message.",
    );
  });

  it("keeps the generic text when the schema, not a filter, generated the message", () => {
    const claude = providerClients.get(ProviderDriverKind.make("claudeAgent"));
    const autoCompact = deriveProviderSettingsFields(claude!).find(
      (field) => field.key === "autoCompactWindow",
    );
    expect(autoCompact?.accepts?.("abc")).toBe(false);
    expect(autoCompact?.rejection?.("abc")).toBeUndefined();
  });

  it("has no message for a value the field accepts, so the generic one shows", () => {
    expect(launchArgs().rejection?.("--no-lsp")).toBeUndefined();
    expect(rejectionText(undefined, m)).toBeUndefined();
  });
});

describe("reconcileRowsDraft", () => {
  let nextId = 0;
  const toRows = (values: ReadonlyArray<string>) =>
    values.map((value) => ({ id: nextId++, value }));
  const equal = (left: ReadonlyArray<string>, right: ReadonlyArray<string>) =>
    left.length === right.length && left.every((value, index) => value === right[index]);

  it("keeps row ids when the published value echoes back", () => {
    const seeded = seedRowsDraft(["a"], toRows);
    const edited = { rows: [...seeded.rows, { id: 99, value: "" }], seen: seeded.seen };
    const draft = { ...edited, lastPublished: ["a", ""] };
    const next = reconcileRowsDraft(draft, ["a", ""], equal, toRows);
    expect(next.rows).toBe(draft.rows);
    expect(next.seen).toEqual(["a", ""]);
    expect(next.lastPublished).toBeUndefined();
  });

  it("reseeds rows when the value changes from outside", () => {
    const draft = { ...seedRowsDraft(["a"], toRows), lastPublished: ["b"] };
    const next = reconcileRowsDraft(draft, ["c"], equal, toRows);
    expect(next.rows.map((row) => row.value)).toEqual(["c"]);
    expect(next.lastPublished).toBeUndefined();
  });
});
