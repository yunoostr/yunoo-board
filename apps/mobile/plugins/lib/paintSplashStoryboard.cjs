"use strict";

const COLOR_NAME = "SplashScreenBackground";

/** Points a parsed SplashScreen.storyboard at the color set expo-splash-screen writes. */
function paintSplashStoryboard(storyboard) {
  const { scenes, resources } = storyboard.document;
  const view = scenes[0].scene[0].objects[0].viewController[0].view[0];
  const background = view.color?.find((color) => color.$.key === "backgroundColor");
  if (!background) {
    throw new Error("withIosSplashBackground: SplashScreen.storyboard has no background color.");
  }
  background.$ = { key: "backgroundColor", name: COLOR_NAME };
  // The color set wins at run time; Interface Builder only asks for a value here.
  resources[0].namedColor = [
    {
      $: { name: COLOR_NAME },
      color: [{ $: { white: "1", alpha: "1", colorSpace: "calibratedWhite" } }],
    },
  ];
  return storyboard;
}

module.exports = { paintSplashStoryboard };
