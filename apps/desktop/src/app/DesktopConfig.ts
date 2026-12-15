// @effect-diagnostics nodeBuiltinImport:off - Pre-ready startup code cannot use Effect services.
import * as NodeFS from "node:fs";
import { OtlpHeadersFromString, OtlpProtocol } from "@yunoo/shared/observability";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";

const trimNonEmptyOption = (value: string): Option.Option<string> => {
  const trimmed = value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
};

export const trimmedString = (name: string) =>
  Config.String(name).pipe(Config.option, Config.map(Option.flatMap(trimNonEmptyOption)));

const commaSeparatedStrings = (name: string) =>
  trimmedString(name).pipe(
    Config.map(
      Option.match({
        onNone: () => [],
        onSome: (value) =>
          value
            .split(",")
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0),
      }),
    ),
  );

const compactEnv = (env: Readonly<Record<string, string | undefined>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );

export const DesktopConfig = Config.all({
  appDataDirectory: trimmedString("APPDATA"),
  xdgConfigHome: trimmedString("XDG_CONFIG_HOME"),
  xdgDataHome: trimmedString("XDG_DATA_HOME"),
  yunooHome: trimmedString("YUNOO_HOME"),
  devServerUrl: Config.URL("VITE_DEV_SERVER_URL").pipe(Config.option),
  appUserModelIdOverride: trimmedString("YUNOO_DESKTOP_APP_USER_MODEL_ID"),
  devRemoteYunooServerEntryPath: trimmedString("YUNOO_DEV_REMOTE_YUNOO_SERVER_ENTRY_PATH"),
  configuredBackendPort: Config.Port("YUNOO_PORT").pipe(Config.option),
  commitHashOverride: trimmedString("YUNOO_COMMIT_HASH"),
  desktopLanHostOverride: trimmedString("YUNOO_DESKTOP_LAN_HOST"),
  desktopHttpsEndpointUrls: commaSeparatedStrings("YUNOO_DESKTOP_HTTPS_ENDPOINTS"),
  otlpTracesUrl: trimmedString("YUNOO_OTLP_TRACES_URL"),
  otlpMetricsUrl: trimmedString("YUNOO_OTLP_METRICS_URL"),
  otlpLogsUrl: trimmedString("YUNOO_OTLP_LOGS_URL"),
  otlpExportIntervalMs: Config.Int("YUNOO_OTLP_EXPORT_INTERVAL_MS").pipe(
    Config.withDefault(10_000),
  ),
  otlpHeaders: Config.schema(OtlpHeadersFromString, "YUNOO_OTLP_HEADERS").pipe(Config.option),
  otlpProtocol: Config.schema(OtlpProtocol, "YUNOO_OTLP_PROTOCOL").pipe(
    Config.withDefault("http/json"),
  ),
  desktopLauncherPath: trimmedString("YUNOO_DESKTOP_LAUNCHER_PATH"),
  appImagePath: trimmedString("APPIMAGE"),
  appImageMountPath: trimmedString("APPDIR"),
  xdgCacheHome: trimmedString("XDG_CACHE_HOME"),
  mockUpdateServerPort: Config.Port("YUNOO_DESKTOP_MOCK_UPDATE_SERVER_PORT").pipe(Config.option),
});

export const layerTest = (env: Readonly<Record<string, string | undefined>>) =>
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: compactEnv(env) }));

// Children of another AppImage (an editor's terminal) inherit its APPIMAGE and APPDIR, so the
// variable counts only when this app's resources are under that mount. A symlinked TMPDIR makes
// the same directory reachable by two names, so both sides are resolved first.
export const runningAppImagePath = (input: {
  readonly appImagePath: Option.Option<string>;
  readonly appImageMountPath: Option.Option<string>;
  readonly resourcesPath: string;
  readonly path: Pick<Path.Path, "relative" | "isAbsolute">;
}): Option.Option<string> => {
  if (Option.isNone(input.appImageMountPath)) return Option.none();
  const real = (path: string) => {
    try {
      return NodeFS.realpathSync(path);
    } catch {
      return path;
    }
  };
  const relative = input.path.relative(
    real(input.appImageMountPath.value),
    real(input.resourcesPath),
  );
  const inside = relative !== "" && !relative.startsWith("..") && !input.path.isAbsolute(relative);
  return inside ? input.appImagePath : Option.none();
};
