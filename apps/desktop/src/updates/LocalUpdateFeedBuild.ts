import * as Context from "effect/Context";

declare const __YUNOO_LOCAL_UPDATE_FEED__: boolean | undefined;

/**
 * True only in a build made with YUNOO_DESKTOP_LOCAL_UPDATE_FEED=1 (the update rehearsals and local
 * tests); release.yml never sets it, so release builds ignore the mock feed port.
 */
export const LocalUpdateFeedBuild = Context.Reference<boolean>(
  "@yunoo/desktop/updates/LocalUpdateFeedBuild",
  {
    defaultValue: () =>
      typeof __YUNOO_LOCAL_UPDATE_FEED__ !== "undefined" && __YUNOO_LOCAL_UPDATE_FEED__ === true,
  },
);
