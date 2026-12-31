import { ProviderInstanceId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import { shortModelList } from "./chatModelList";

const model = (provider: string, name: string, more: Partial<ModelOption> = {}): ModelOption => ({
  key: `${provider}:${name}`,
  slug: name,
  label: name,
  subtitle: "",
  providerKey: provider,
  providerLabel: provider,
  providerDriver: provider,
  isDefault: false,
  isLegacy: false,
  capabilities: null,
  selection: { instanceId: ProviderInstanceId.make(provider), model: name },
  ...more,
});
const group = (provider: string, models: ReadonlyArray<ModelOption>): ProviderGroup => ({
  providerKey: provider,
  providerLabel: provider,
  models,
});

const groups = [
  group("clay", [
    model("clay", "one"),
    model("clay", "old", { isLegacy: true }),
    model("clay", "gone", { isUnavailable: true }),
    model("clay", "secret", { isHidden: true }),
    ...["two", "three", "four", "five", "six", "seven"].map((name) => model("clay", name)),
  ]),
  group("glaze", [model("glaze", "blue"), model("glaze", "green")]),
];
const is = (key: string) => (option: ModelOption) => option.key === key;
const names = (favorites: ReadonlyArray<string>, applied: string, tried = applied) =>
  shortModelList(groups, new Set(favorites), is(applied), is(tried)).map(({ label }) => label);

describe("shortModelList", () => {
  it("offers the first six current models of the provider in use", () => {
    expect(names([], "clay:one")).toEqual(["one", "two", "three", "four", "five", "six"]);
    expect(names([], "glaze:blue")).toEqual(["blue", "green"]);
  });

  it("offers the favorites of every provider instead, with the one in use", () => {
    expect(names(["clay:two", "glaze:green"], "clay:one")).toEqual(["one", "two", "green"]);
  });

  it("keeps the one in use and the one being tried, whatever they are", () => {
    expect(names(["clay:two"], "clay:secret", "clay:old")).toEqual(["old", "secret", "two"]);
  });

  it("does not change its rows while another provider's favorite is tried", () => {
    const favorites = ["clay:two", "glaze:green"];
    expect(names(favorites, "clay:one", "glaze:green")).toEqual(names(favorites, "clay:one"));
  });
});
