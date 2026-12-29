// @ts-check
const packageJson = require("./package.json");
const { production } = require("./eas.json").build;

// The hash of everything native: a build and the updates it can run share it
// (docs/operations/03_release.md#runtime-version). The app version stays out of it.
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
      contents: JSON.stringify([
        packageJson.reanimated,
        packageJson["enriched-markdown"],
        production.ios.image,
        production.android,
        production.env.ORG_GRADLE_PROJECT_reactNativeArchitectures,
      ]),
      reasons: ["nativeOptions"],
    },
    // Expo skips symlinks when hashing local modules.
    {
      type: "file",
      filePath: "../../native/apple-speech/AppleSpeechEngine.swift",
      reasons: ["appleSpeech"],
    },
  ],
};
