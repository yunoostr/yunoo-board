import type {
  AppsPause,
  AppTroubles,
  EnvironmentId,
  LostApp,
  ServerConfig,
} from "@yunoo/contracts";

/**
 * Something that stops bots from using the owner's apps, as an item of the inbox. A lost connection
 * is there until it works again or is gone; a used-up plan until it has calls again, or until the
 * owner puts the message away.
 */
export interface EnvironmentAppTrouble {
  readonly environmentId: EnvironmentId;
  readonly item: {
    readonly id: string;
    readonly createdAt: string;
    readonly doneAt: null;
  } & (
    | { readonly kind: "lost"; readonly lost: LostApp }
    | { readonly kind: "pause"; readonly pause: AppsPause }
  );
}

export interface EnvironmentAppTroubles {
  readonly entries: ReadonlyArray<EnvironmentAppTrouble>;
  /** The servers that have yet to say. */
  readonly loading: ReadonlyArray<EnvironmentId>;
}

/** Whether a server tells what stops its apps: it knows how to, and its apps are on. */
export const tellsAppTroubles = (config: Pick<ServerConfig, "environment" | "settings">) =>
  config.environment.capabilities.appTroubles === true && config.settings.appsEnabled;

/** What each connected server says stops its apps. One that could not say so has nothing listed. */
export function readAppTroubles(
  servers: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly troubles: AppTroubles | null;
    readonly hasFailed: boolean;
  }>,
): EnvironmentAppTroubles {
  const entries: Array<EnvironmentAppTrouble> = [];
  const loading: Array<EnvironmentId> = [];
  for (const { environmentId, hasFailed, troubles } of servers) {
    if (troubles === null) {
      if (!hasFailed) loading.push(environmentId);
      continue;
    }
    for (const lost of troubles.lost) {
      const id = `app-lost:${lost.id}`;
      const item = { kind: "lost", lost, id, createdAt: lost.seenAt, doneAt: null } as const;
      entries.push({ environmentId, item });
    }
    const { pause } = troubles;
    // With no connected app, nothing is stopped.
    if (pause !== null && !pause.seen && pause.apps.length > 0) {
      const id = `apps-pause:${pause.at}`;
      const item = { kind: "pause", pause, id, createdAt: pause.at, doneAt: null } as const;
      entries.push({ environmentId, item });
    }
  }
  return { entries, loading };
}
