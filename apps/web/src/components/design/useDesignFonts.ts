import { useSyncExternalStore } from "react";

import { onImportedFont } from "./fonts/importedFonts";

let loaded = 0;
const subscribe = (listener: () => void) => {
  const onLoad = () => {
    loaded++;
    listener();
  };
  document.fonts.addEventListener("loadingdone", onLoad);
  document.fonts.addEventListener("loadingerror", onLoad);
  const stop = onImportedFont(onLoad);
  return () => {
    document.fonts.removeEventListener("loadingdone", onLoad);
    document.fonts.removeEventListener("loadingerror", onLoad);
    stop();
  };
};

/** Goes up each time a font comes in, since a text then takes another room, or could not be read. */
export const useDesignFonts = (): number => useSyncExternalStore(subscribe, () => loaded);
