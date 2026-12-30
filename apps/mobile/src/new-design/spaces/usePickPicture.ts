import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { type Picture, pickPicture } from "./space-picture";

/** Asks for a picture of the phone and says what is wrong with it; null when there is none to use. */
export function usePickPicture() {
  const gt = useGT();
  return async (): Promise<Picture | null> => {
    const picked = await pickPicture();
    if (picked === "unavailable") {
      Dialog.alert(gt`Could not open the photo library.`);
      return null;
    }
    if (picked === "unreadable") {
      Dialog.alert(gt`This image can't be opened. Try a PNG, a JPEG or a WebP.`);
      return null;
    }
    return picked;
  };
}
