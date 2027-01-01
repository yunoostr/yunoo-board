import { type BotId, type BotSecret, type BotSecretId } from "@yunoo/contracts";
import * as Redacted from "effect/Redacted";
import { describe, expect, it } from "vite-plus/test";

import {
  draftAccess,
  draftChanges,
  EMPTY_SECRET_DRAFT,
  fieldValueOf,
  typedValueOf,
} from "./secretDraft.logic";

const MADE = "2026-12-10T00:00:00.000Z";
const LATER = "2026-12-20T00:00:00.000Z";
const id = (name: string) => name as BotId;
const bots = ["colette", "felix"].map((name) => ({ id: id(name), createdAt: LATER }));
const secret: BotSecret = {
  id: "s1" as BotSecretId,
  name: "SHOP_API_KEY",
  description: "Reads orders",
  // `ghost` is a bot the server cannot read: it is not in the list of bots.
  access: {
    type: "some",
    bots: [
      { id: id("felix"), since: MADE },
      { id: id("ghost"), since: MADE },
    ],
  },
  version: 3,
  createdAt: MADE,
  valueChangedAt: MADE,
  value: "kept",
  overriddenFor: [],
};

describe("draftAccess", () => {
  it("chooses nobody for a new key", () => {
    expect(draftAccess(EMPTY_SECRET_DRAFT, null, bots)).toBeNull();
    expect(draftAccess({ ...EMPTY_SECRET_DRAFT, scope: "some" }, null, bots)).toEqual({
      type: "none",
    });
  });

  it("keeps the bots that have the key, one that cannot be read too", () => {
    const picked = new Map([[id("colette"), true]]);
    expect(draftAccess({ ...EMPTY_SECRET_DRAFT, picked }, secret, bots)).toEqual({
      type: "some",
      bots: [
        { id: "felix", since: MADE },
        { id: "ghost", since: MADE },
        { id: "colette", since: LATER },
      ],
    });
  });

  it("leaves out a chosen bot that was deleted meanwhile", () => {
    const picked = new Map([[id("gone"), true]]);
    expect(draftAccess({ ...EMPTY_SECRET_DRAFT, scope: "some", picked }, null, bots)).toEqual({
      type: "none",
    });
  });
});

describe("draftChanges", () => {
  it("is null when what was typed is what the key has", () => {
    const picked = new Map([
      [id("felix"), true],
      [id("colette"), false],
    ]);
    const same = { name: "shop-api-key ", description: " Reads orders ", value: "", picked };
    expect(draftChanges(EMPTY_SECRET_DRAFT, secret, bots)).toBeNull();
    expect(draftChanges(same, secret, bots)).toBeNull();
  });

  it("sends only what changes", () => {
    const changes = draftChanges(
      { ...EMPTY_SECRET_DRAFT, description: "", value: fieldValueOf("line 1\r\nline 2\n") },
      secret,
      bots,
    );
    expect(Object.keys(changes ?? {})).toEqual(["description", "value"]);
    expect(changes?.description).toBe("");
    expect(changes?.value === undefined ? null : Redacted.value(changes.value)).toBe(
      "line 1\nline 2",
    );
  });

  // The server may keep choices it cannot show: an access sent back unchanged would erase them.
  it.each<BotSecret["access"]>([{ type: "none" }, { type: "all" }, secret.access])(
    "leaves the access out unless the person changed it: $type",
    (access) => {
      const draft = {
        ...EMPTY_SECRET_DRAFT,
        description: "Ships orders",
        scope: access.type === "all" ? ("all" as const) : ("some" as const),
      };
      expect(draftChanges(draft, { ...secret, access }, bots)).toEqual({
        description: "Ships orders",
      });
    },
  );
});

it("holds several lines in a field that has one", () => {
  const held = fieldValueOf("-----BEGIN KEY-----\nabc\n\ndef\n");
  expect(held).not.toContain("\n");
  expect(typedValueOf(held)).toBe("-----BEGIN KEY-----\nabc\n\ndef");
});
