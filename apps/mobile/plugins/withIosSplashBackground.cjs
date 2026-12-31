"use strict";

// expo-splash-screen writes its colors to the SplashScreenBackground color set, but points the
// storyboard at them only when the splash has an image: without one, iOS opens on the system's
// white or black. Precede expo-splash-screen, whose own mod must run first.

const { withMod } = require("expo/config-plugins");
const { paintSplashStoryboard } = require("./lib/paintSplashStoryboard.cjs");

module.exports = function withIosSplashBackground(config) {
  return withMod(config, {
    platform: "ios",
    mod: "splashScreenStoryboard",
    action: (config) => ({ ...config, modResults: paintSplashStoryboard(config.modResults) }),
  });
};
