import { BOT_PICTURE_MAX_BYTES } from "@yunoo/contracts";

/** What the server takes as a bot's picture. */
export const BOT_PHOTO_TYPES = ["image/png", "image/jpeg", "image/webp"];

type BotPhoto =
  | { readonly kind: "photo"; readonly dataUrl: string }
  | { readonly kind: "too-large" }
  | { readonly kind: "unreadable" };

/** Reads a picked file and checks it really is a picture, before a bot is created with it. */
export async function readBotPhoto(file: File): Promise<BotPhoto> {
  if (file.size > BOT_PICTURE_MAX_BYTES) return { kind: "too-large" };
  if (!BOT_PHOTO_TYPES.includes(file.type)) return { kind: "unreadable" };
  const dataUrl = await new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
  if (dataUrl === null) return { kind: "unreadable" };
  const image = new Image();
  image.src = dataUrl;
  return image.decode().then(
    () => ({ kind: "photo", dataUrl }),
    () => ({ kind: "unreadable" }),
  );
}
