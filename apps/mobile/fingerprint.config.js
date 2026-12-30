// @ts-check
const packageJson = require("./package.json");
const { production } = require("./eas.json").build;

// The hash of everything native: a build and the updates it can run share it
// (docs/operations/03_release.md#runtime-version). The app version stays out of it.
// scripts/lib/runtime-version-hash.ts drops a source marked for the other platform only.
module.exports = {
  nativeModuleSourceType: "files",
  // Expo's defaults, plus the npm scripts and .gitignore, which no build reads.
  sourceSkips: [
    "ExpoConfigVersions",
    "ExpoConfigRuntimeVersionIfString",
    "PackageJsonScriptsAll",
    "GitIgnore",
    "EasJson",
    "Easignore",
    "AutolinkingConfigPaths",
  ],
  extraSources: [
    // What a build reads outside the sources Expo hashes: the options the podspecs and Gradle files
    // of two packages take from package.json, and the Xcode image and Gradle settings of eas.json.
    {
      type: "contents",
      id: "nativeOptions",
      contents: JSON.stringify([packageJson.reanimated, packageJson["enriched-markdown"]]),
      reasons: ["nativeOptions"],
    },
    {
      type: "contents",
      id: "xcodeImage",
      contents: JSON.stringify(production.ios.image),
      reasons: ["iosOnly"],
    },
    {
      type: "contents",
      id: "gradleSettings",
      contents: JSON.stringify([
        production.android,
        production.env.ORG_GRADLE_PROJECT_reactNativeArchitectures,
      ]),
      reasons: ["androidOnly"],
    },
    // Files that plugins copy into the native project, by a path Expo does not follow.
    { type: "dir", filePath: "assets/widget", reasons: ["iosOnly"] },
    { type: "file", filePath: "assets/notification-icon.png", reasons: ["androidOnly"] },
    {
      type: "file",
      filePath: "generated-uniwind-default-theme-variables.json",
      reasons: ["androidOnly"],
    },
    // Expo skips symlinks when hashing local modules.
    {
      type: "file",
      filePath: "../../native/apple-speech/AppleSpeechEngine.swift",
      reasons: ["iosOnly"],
    },
  ],
};
