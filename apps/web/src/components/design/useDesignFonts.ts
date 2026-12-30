import { useSyncExternalStore } from "react";

let loaded = 0;
const subscribe = (listener: () => void) => {
  const onLoad = () => {
    loaded++;
    listener();
  };
  document.fonts.addEventListener("loadingdone", onLoad);
  return () => document.fonts.removeEventListener("loadingdone", onLoad);
};

/** Goes up each time a font comes in, since a text then takes another room. */
export const useDesignFonts = (): number => useSyncExternalStore(subscribe, () => loaded);
