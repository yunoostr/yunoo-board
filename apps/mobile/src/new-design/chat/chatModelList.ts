import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";

const MAX_MODELS = 6;

/**
 * The few models worth a row: the favorites, or the ones of the provider in use when there are
 * none. The one in use and the one being tried are always among them, in the catalog's order.
 */
export function shortModelList(
  groups: ReadonlyArray<ProviderGroup>,
  favorites: ReadonlySet<string>,
  isApplied: (model: ModelOption) => boolean,
  isTried: (model: ModelOption) => boolean,
): ReadonlyArray<ModelOption> {
  const named = (model: ModelOption) => isApplied(model) || isTried(model);
  const offered = groups.flatMap((group) =>
    group.models.filter((model) => !model.isHidden || named(model)),
  );
  const provider = offered.find(isApplied)?.selection.instanceId;
  const liked = offered.filter((model) => favorites.has(model.key));
  const pool =
    liked.length > 0
      ? liked
      : offered.filter(
          (model) =>
            !model.isLegacy &&
            !model.isUnavailable &&
            (provider === undefined || model.selection.instanceId === provider),
        );
  const kept = new Set(pool.slice(0, MAX_MODELS));
  return offered.filter((model) => kept.has(model) || named(model));
}
