"use strict";

// expo-splash-screen writes its colors to the SplashScreenBackground color set, but points the
// storyboard at them only when the splash has an image: without one, iOS opens on the system's
// white or black. Precede expo-splash-screen, whose own mod must run first.

const { withMod } = require("expo/config-plugins");

const COLOR_NAME = "SplashScreenBackground";

module.exports = function withIosSplashBackground(config) {
  return withMod(config, {
    platform: "ios",
    mod: "splashScreenStoryboard",
    action: (config) => {
      const { document } = config.modResults;
      const view = document.scenes[0].scene[0].objects[0].viewController[0].view[0];
      const background = view.color?.find((color) => color.$.key === "backgroundColor");
      if (!background) {
        throw new Error(
          "withIosSplashBackground: SplashScreen.storyboard has no background color.",
        );
      }
      background.$ = { key: "backgroundColor", name: COLOR_NAME };
      // The color set wins at run time; Interface Builder only asks for a value here.
      document.resources[0].namedColor = [
        {
          $: { name: COLOR_NAME },
          color: [{ $: { white: "1", alpha: "1", colorSpace: "calibratedWhite" } }],
        },
      ];
      return config;
    },
  });
};
