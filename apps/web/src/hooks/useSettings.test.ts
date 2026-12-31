import { DEFAULT_SERVER_SETTINGS, ProviderInstanceId } from "@yunoo/contracts";
import {
  DEFAULT_CLIENT_SETTINGS,
  type ClientSettings,
  ClientSettingsSchema,
} from "@yunoo/contracts/settings";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const persistenceMocks = vi.hoisted(() => ({
  getClientSettings: vi.fn<() => Promise<ClientSettings | null>>(),
  setClientSettings: vi.fn<(settings: ClientSettings) => Promise<void>>(),
}));

vi.mock("~/localApi", () => ({
  ensureLocalApi: () => ({ persistence: persistenceMocks }),
}));

import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
  ensureClientSettingsHydrated,
  getClientSettings,
  mergeEnvironmentSettings,
  migrateClientSettings,
  persistClientSettingsPatch,
  persistClientSettingsUpdate,
  prepareModelPreferencesPatch,
} from "./useSettings";
import { applyServerSettingsPatch } from "@yunoo/shared/serverSettings";
import { removeLocalStorageItem } from "./useLocalStorage";

const decodeSettings = Schema.decodeSync(ClientSettingsSchema);
const encodeSettings = Schema.encodeSync(ClientSettingsSchema);
const OldSettingsSchema = Schema.Struct(
  Struct.omit(ClientSettingsSchema.fields, ["newDesignNoticePending"]),
);
const BeforeInAppLinksSchema = Schema.Struct(
  Struct.omit(ClientSettingsSchema.fields, ["browserLinkTargetMigrated"]),
);
const decodeBeforeInAppLinks = Schema.decodeSync(BeforeInAppLinksSchema);
const encodeBeforeInAppLinks = Schema.encodeSync(BeforeInAppLinksSchema);
const decodeOldSettings = Schema.decodeSync(OldSettingsSchema);
const encodeOldSettings = Schema.encodeSync(OldSettingsSchema);

beforeEach(() => {
  persistenceMocks.getClientSettings.mockReset().mockResolvedValue(null);
  persistenceMocks.setClientSettings.mockReset().mockResolvedValue(undefined);
  __resetClientSettingsPersistenceForTests();
  removeLocalStorageItem("yunoo:browser-link-target:v1");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("client settings hydration", () => {
  const savedSettings = {
    ...DEFAULT_CLIENT_SETTINGS,
    timestampFormat: "12-hour" as const,
    favorites: [{ provider: ProviderInstanceId.make("codex_work"), model: "gpt-5.6" }],
  };
  const onboardingCompletedAt = "2026-09-05T12:00:00.000Z";
  const complete = (current: ClientSettings) => ({ ...current, onboardingCompletedAt });

  it("waits for saved model preferences before applying the first server edit", async () => {
    const provider = ProviderInstanceId.make("codex_work");
    let finishRead!: (settings: ClientSettings) => void;
    persistenceMocks.getClientSettings.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRead = resolve;
      }),
    );
    const patch = prepareModelPreferencesPatch(DEFAULT_SERVER_SETTINGS, {
      setModelFavorites: [{ provider, model: "new", favorite: true }],
      setModelsHidden: [{ provider, model: "new", hidden: true }],
    });
    expect(getClientSettings()).toBe(DEFAULT_CLIENT_SETTINGS);
    finishRead({
      ...savedSettings,
      providerModelPreferences: {
        [provider]: { hiddenModels: ["saved-hidden"], modelOrder: ["saved-order"] },
      },
    });
    const edited = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, await patch);
    expect(edited.favorites).toEqual([...savedSettings.favorites, { provider, model: "new" }]);
    expect(edited.providerModelPreferences?.[provider]).toEqual({
      hiddenModels: ["saved-hidden", "new"],
      modelOrder: ["saved-order"],
    });
  });

  it("rejects completion after a failed read and preserves saved preferences on retry", async () => {
    const failure = new Error("storage unavailable");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    persistenceMocks.getClientSettings
      .mockRejectedValueOnce(failure)
      .mockResolvedValue(savedSettings);

    await expect(persistClientSettingsUpdate(complete)).rejects.toBe(failure);
    expect(persistenceMocks.setClientSettings).not.toHaveBeenCalled();
    expect(getClientSettings()).toBe(DEFAULT_CLIENT_SETTINGS);

    const completedSettings = { ...savedSettings, onboardingCompletedAt };
    await expect(persistClientSettingsUpdate(complete)).resolves.toEqual(completedSettings);
    expect(persistenceMocks.setClientSettings).toHaveBeenCalledExactlyOnceWith(completedSettings);
    expect(persistenceMocks.getClientSettings).toHaveBeenCalledTimes(2);
  });

  it("holds patches until a pending read supplies the saved preferences", async () => {
    let finishRead!: (settings: ClientSettings) => void;
    persistenceMocks.getClientSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRead = resolve;
        }),
    );
    const persisted = new Promise<ClientSettings>((resolve) => {
      persistenceMocks.setClientSettings.mockImplementationOnce(async (settings) => {
        resolve(settings);
      });
    });

    const hydration = ensureClientSettingsHydrated();
    persistClientSettingsPatch({ wordWrap: false });
    expect(getClientSettings()).toBe(DEFAULT_CLIENT_SETTINGS);
    expect(persistenceMocks.setClientSettings).not.toHaveBeenCalled();

    finishRead(savedSettings);
    await hydration;
    await expect(persisted).resolves.toEqual({ ...savedSettings, wordWrap: false });
    expect(persistenceMocks.getClientSettings).toHaveBeenCalledOnce();
  });
});

describe("new design by default", () => {
  // Whole settings, saved by a version that knows every one but the note.
  const savedByOldVersion = (settings: ClientSettings) =>
    decodeSettings(encodeOldSettings(decodeOldSettings(encodeSettings(settings))));

  it("is on for a new install, with nothing to announce", async () => {
    await ensureClientSettingsHydrated();
    expect(getClientSettings()).toMatchObject({
      newDesignEnabled: true,
      newDesignNoticePending: false,
    });
    expect(persistenceMocks.setClientSettings).not.toHaveBeenCalled();
  });

  it("is on after an update from settings that never held it, and says so once", async () => {
    persistenceMocks.getClientSettings.mockResolvedValue(decodeSettings({}));
    await ensureClientSettingsHydrated();
    const settings = getClientSettings();
    expect(settings).toMatchObject({ newDesignEnabled: true, newDesignNoticePending: true });
    await vi.waitFor(() =>
      expect(persistenceMocks.setClientSettings).toHaveBeenCalledWith(settings),
    );
    expect(migrateClientSettings(settings)).toBeNull();
  });

  // regression: an older version saved any setting, and the next start turned the new design back on
  it("stays off once turned off, even after an older version saved the settings", async () => {
    let stored: ClientSettings = DEFAULT_CLIENT_SETTINGS;
    persistenceMocks.getClientSettings.mockImplementation(async () => stored);
    persistenceMocks.setClientSettings.mockImplementation(async (settings) => {
      stored = settings;
    });
    await ensureClientSettingsHydrated();
    await persistClientSettingsPatch({ newDesignEnabled: false });
    expect(stored.newDesignEnabled).toBe(false);

    stored = savedByOldVersion({ ...stored, wordWrap: false });
    expect("newDesignNoticePending" in stored).toBe(false);
    __resetClientSettingsPersistenceForTests();
    await ensureClientSettingsHydrated();
    expect(getClientSettings()).toMatchObject({ newDesignEnabled: false, wordWrap: false });
    await vi.waitFor(() => expect(stored.newDesignNoticePending).toBe(true));
    expect(stored.newDesignEnabled).toBe(false);
  });
});

describe("links in Yunoo's browser by default", () => {
  // Whole settings, saved by a version that opened links in the system browser by default.
  const savedByOldVersion = (settings: ClientSettings) =>
    decodeSettings(encodeBeforeInAppLinks(decodeBeforeInAppLinks(encodeSettings(settings))));
  let stored: ClientSettings | null;
  const restart = async () => {
    __resetClientSettingsPersistenceForTests();
    await ensureClientSettingsHydrated();
    return getClientSettings().browserLinkTarget;
  };

  beforeEach(() => {
    stored = null;
    persistenceMocks.getClientSettings.mockImplementation(async () => stored);
    persistenceMocks.setClientSettings.mockImplementation(async (settings) => {
      stored = settings;
    });
  });

  it("is on for a new install, and a choice of the default browser stays", async () => {
    expect(await restart()).toBe("app");
    expect(stored).toBeNull();
    await persistClientSettingsPatch({ browserLinkTarget: "system" });
    expect(await restart()).toBe("system");
  });

  it("replaces once the target an older version saved, then keeps the choice", async () => {
    stored = savedByOldVersion({ ...DEFAULT_CLIENT_SETTINGS, browserLinkTarget: "system" });
    expect(await restart()).toBe("app");
    await vi.waitFor(() => expect(stored?.browserLinkTarget).toBe("app"));
    await persistClientSettingsPatch({ browserLinkTarget: "system" });
    expect(await restart()).toBe("system");
  });

  it.each(["app", "system"] as const)(
    "keeps %s after an older version saves its settings again",
    async (choice) => {
      stored = savedByOldVersion({ ...DEFAULT_CLIENT_SETTINGS, browserLinkTarget: "system" });
      await restart();
      await persistClientSettingsPatch({ browserLinkTarget: choice });
      stored = savedByOldVersion({
        ...DEFAULT_CLIENT_SETTINGS,
        browserLinkTarget: "system",
        wordWrap: false,
      });
      expect(await restart()).toBe(choice);
      expect(getClientSettings().wordWrap).toBe(false);
    },
  );
});

describe("sidebar mode migration", () => {
  // What a version before the sidebar modes saved: its whole snapshot, the old switch included.
  const savedByOldVersion = (botThreadsInList: boolean): ClientSettings => ({
    ...DEFAULT_CLIENT_SETTINGS,
    timestampFormat: "12-hour",
    sidebarBotThreadsInListEnabled: botThreadsInList,
  });

  it.each([true, false])(
    "moves an update to the bots mode, notice pending, old key dropped and saved (was %s)",
    async (botThreadsInList) => {
      persistenceMocks.getClientSettings.mockResolvedValue(savedByOldVersion(botThreadsInList));
      await ensureClientSettingsHydrated();
      const settings = getClientSettings();
      expect(settings.sidebarMode).toBe("bots");
      expect(settings.sidebarModeNoticePending).toBe(true);
      expect(settings.timestampFormat).toBe("12-hour");
      expect("sidebarBotThreadsInListEnabled" in settings).toBe(false);
      await vi.waitFor(() =>
        expect(persistenceMocks.setClientSettings).toHaveBeenCalledWith(settings),
      );
    },
  );

  it("is ready without waiting for the migration's write", async () => {
    persistenceMocks.getClientSettings.mockResolvedValue(savedByOldVersion(true));
    persistenceMocks.setClientSettings.mockReturnValue(new Promise<void>(() => undefined));
    await ensureClientSettingsHydrated();
    expect(getClientSettings().sidebarMode).toBe("bots");
    expect(getClientSettings().sidebarModeNoticePending).toBe(true);
  });

  it("saves the migration before a change made right after", async () => {
    persistenceMocks.getClientSettings.mockResolvedValue(savedByOldVersion(false));
    let finishMigration!: () => void;
    persistenceMocks.setClientSettings.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishMigration = resolve;
        }),
    );
    await ensureClientSettingsHydrated();
    const migrated = getClientSettings();
    const patch = persistClientSettingsPatch({ wordWrap: false });
    await vi.waitFor(() => expect(persistenceMocks.setClientSettings).toHaveBeenCalledTimes(1));
    finishMigration();
    await patch;
    expect(persistenceMocks.setClientSettings).toHaveBeenNthCalledWith(1, migrated);
    expect(persistenceMocks.setClientSettings).toHaveBeenNthCalledWith(2, {
      ...migrated,
      wordWrap: false,
    });
  });

  // regression: a tab on the old version rewrote the old key, and the other tab lost "Threads"
  it("keeps this tab's mode when a tab on the old version saves the old key", async () => {
    vi.stubGlobal("window", new EventTarget());
    try {
      persistenceMocks.getClientSettings.mockResolvedValue({
        ...DEFAULT_CLIENT_SETTINGS,
        sidebarMode: "threads",
      });
      await ensureClientSettingsHydrated();
      // The old version knows no sidebar mode: its write drops it, so it reads back as the default.
      persistenceMocks.getClientSettings.mockResolvedValue(savedByOldVersion(true));
      window.dispatchEvent(
        Object.assign(new Event("storage"), { key: "yunoo:client-settings:v1" }),
      );
      await vi.waitFor(() => expect(persistenceMocks.setClientSettings).toHaveBeenCalledTimes(1));
      const repaired = getClientSettings();
      expect(repaired.sidebarMode).toBe("threads");
      expect(repaired.sidebarModeNoticePending).toBe(false);
      expect(repaired.timestampFormat).toBe("12-hour");
      expect("sidebarBotThreadsInListEnabled" in repaired).toBe(false);
      expect(persistenceMocks.setClientSettings).toHaveBeenCalledWith(repaired);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows no notice on a new install and saves nothing", async () => {
    await ensureClientSettingsHydrated();
    expect(getClientSettings().sidebarMode).toBe("bots");
    expect(getClientSettings().sidebarModeNoticePending).toBe(false);
    expect(persistenceMocks.setClientSettings).not.toHaveBeenCalled();
  });

  it("keeps a mode this version saved, and a dismissed notice stays dismissed", async () => {
    persistenceMocks.getClientSettings.mockResolvedValue({
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarMode: "threads",
    });
    await ensureClientSettingsHydrated();
    expect(getClientSettings().sidebarMode).toBe("threads");
    expect(getClientSettings().sidebarModeNoticePending).toBe(false);
    expect(persistenceMocks.setClientSettings).not.toHaveBeenCalled();
    expect(migrateClientSettings(getClientSettings())).toBeNull();
  });
});

describe("persistClientSettingsPatch", () => {
  it("waits for settings writes in request order", async () => {
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    let finishFirst!: () => void;
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    persistenceMocks.setClientSettings.mockImplementationOnce(() => {
      markFirstStarted();
      return new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
    });

    const firstSettings = { ...DEFAULT_CLIENT_SETTINGS, snapShotFlash: false };
    const secondSettings = { ...firstSettings, snapShotPlaySound: false };
    const first = persistClientSettingsPatch({ snapShotFlash: false });
    await firstStarted;
    const second = persistClientSettingsPatch({ snapShotPlaySound: false });

    expect(persistenceMocks.setClientSettings).toHaveBeenCalledTimes(1);
    expect(getClientSettings()).toEqual(secondSettings);
    finishFirst();
    await Promise.all([first, second]);

    expect(persistenceMocks.setClientSettings).toHaveBeenNthCalledWith(1, firstSettings);
    expect(persistenceMocks.setClientSettings).toHaveBeenNthCalledWith(2, secondSettings);
  });

  // regression: a save in one tab reverted settings another tab saved after it loaded
  it("keeps a setting another tab saved after this tab loaded", async () => {
    vi.stubGlobal("window", new EventTarget());
    try {
      await ensureClientSettingsHydrated();
      const otherTabSettings = { ...DEFAULT_CLIENT_SETTINGS, timestampFormat: "12-hour" as const };
      persistenceMocks.getClientSettings.mockResolvedValue(otherTabSettings);
      window.dispatchEvent(
        Object.assign(new Event("storage"), { key: "yunoo:client-settings:v1" }),
      );

      await persistClientSettingsPatch({ wordWrap: false });

      expect(persistenceMocks.setClientSettings).toHaveBeenLastCalledWith({
        ...otherTabSettings,
        wordWrap: false,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("mergeEnvironmentSettings", () => {
  it("keeps server settlement settings when legacy client data contains retired keys", () => {
    const serverSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      sidebarAutoSettleAfterDays: 14,
      sidebarAutoSettleOnMerge: false,
    };
    const legacyClientSettings = {
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarAutoSettleAfterDays: 1,
      sidebarAutoSettleOnMerge: true,
    };

    const settings = mergeEnvironmentSettings(serverSettings, legacyClientSettings);

    expect(settings.sidebarAutoSettleAfterDays).toBe(14);
    expect(settings.sidebarAutoSettleOnMerge).toBe(false);
  });
});

describe("onboarding completion persistence", () => {
  it("keeps onboarding incomplete after a failed save and preserves preferences on retry", async () => {
    const failure = new Error("disk full");
    const persist = vi
      .fn<(settings: typeof DEFAULT_CLIENT_SETTINGS) => Promise<void>>()
      .mockRejectedValueOnce(failure)
      .mockResolvedValue(undefined);
    const existingSettings = {
      ...DEFAULT_CLIENT_SETTINGS,
      timestampFormat: "12-hour" as const,
      favorites: [
        {
          provider: ProviderInstanceId.make("codex_work"),
          model: "gpt-5.6",
        },
      ],
    };
    __setClientSettingsForTests(existingSettings);
    const onboardingCompletedAt = "2026-09-01T12:00:00.000Z";
    const complete = (current: typeof DEFAULT_CLIENT_SETTINGS) => ({
      ...current,
      onboardingCompletedAt,
    });

    await expect(persistClientSettingsUpdate(complete, persist)).rejects.toBe(failure);
    expect(getClientSettings()).toBe(existingSettings);
    expect(getClientSettings().onboardingCompletedAt).toBeNull();

    const completedSettings = { ...existingSettings, onboardingCompletedAt };
    await expect(persistClientSettingsUpdate(complete, persist)).resolves.toEqual(
      completedSettings,
    );
    expect(getClientSettings()).toEqual(completedSettings);
    expect(persist).toHaveBeenLastCalledWith(completedSettings);
  });
});

it("uses the environment's model preferences after migration, including empty lists", () => {
  const client = {
    ...DEFAULT_CLIENT_SETTINGS,
    favorites: [{ provider: ProviderInstanceId.make("codex_work"), model: "old" }],
    providerModelPreferences: { codex_work: { hiddenModels: ["old"], modelOrder: [] } },
  };
  expect(mergeEnvironmentSettings(DEFAULT_SERVER_SETTINGS, client).favorites).toEqual(
    client.favorites,
  );
  const merged = mergeEnvironmentSettings(
    { ...DEFAULT_SERVER_SETTINGS, favorites: [], providerModelPreferences: {} },
    client,
  );
  expect(merged.favorites).toEqual([]);
  expect(merged.providerModelPreferences).toEqual({});
});
