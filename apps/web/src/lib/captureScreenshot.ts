/**
 * Whether this page can ask the browser for a picture of a screen, window or tab. The desktop app
 * takes its own, from its shortcut, and refuses this request.
 */
export function canCaptureScreenshot(): boolean {
  return (
    window.desktopBridge === undefined &&
    // Absent on phones and on pages served without HTTPS, whatever the types say.
    typeof navigator.mediaDevices?.getDisplayMedia === "function"
  );
}

/** One picture of what the person picks in the browser's own dialog; null when they cancel. */
export async function captureScreenshot(name: string): Promise<File | null> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ audio: false, video: true });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "NotAllowedError") return null;
    throw cause;
  }
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (blob === null) throw new Error("The browser returned no picture.");
    return new File([blob], name, { type: "image/png" });
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}
