import { yunooCharacterFileName } from "@yunoo/client-runtime/state/bots";
import type { BotYunooPicture } from "@yunoo/contracts";

const characterUrls = import.meta.glob<string>(
  "../../../../packages/shared/assets/yunoo-characters/*.svg",
  { query: "?url", import: "default", eager: true },
);

export function yunooCharacterUrl(picture: BotYunooPicture): string | undefined {
  const fileName = yunooCharacterFileName(picture);
  return Object.entries(characterUrls).find(([path]) => path.endsWith(`/${fileName}`))?.[1];
}
