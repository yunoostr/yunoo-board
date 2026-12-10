import { AudioPlayer, type AudioPlayerStatus } from "app-yunoouikit";

export type { AudioPlayerStatus };

export function createAudioPlayer(): AudioPlayer {
  return new AudioPlayer();
}
