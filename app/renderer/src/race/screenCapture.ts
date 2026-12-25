import type { ScreenCaptureRequest } from "../../../shared/screen";

/**
 * Captures the part of the game's window that holds its numbers, once a second, and hands it to the main process.
 * Only that window is captured, and only that part of it leaves this function.
 */

const FRAME_MS = 1000;
/** Test recording: one picture kept this often. */
const PICTURE_MS = 10_000;

export function captureScreen(request: ScreenCaptureRequest): () => void {
  let stopped = false;
  let stream: MediaStream | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const player = document.createElement("video");
  const stop = () => {
    stopped = true;
    clearInterval(timer);
    stream?.getTracks().forEach((track) => track.stop());
    // Chromium never frees a video that still has its stream, even stopped, nor the pictures it holds.
    player.srcObject = null;
  };
  const ended = () => {
    if (stopped) return;
    stop();
    window.coach.screenCaptureEnded();
  };
  void (async () => {
    // Electron's own constraint for a window chosen by the main process.
    const video = { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: request.sourceId, maxFrameRate: 2, maxWidth: 3840, maxHeight: 2160 } };
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: video as unknown as MediaTrackConstraints });
    if (stopped) return stop();
    stream.getVideoTracks()[0]?.addEventListener("ended", ended);
    player.muted = true;
    player.srcObject = stream;
    await player.play();
    if (stopped) return;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("No canvas");
    let lastPicture = 0;
    let busy = false;
    const grab = async () => {
      if (busy || stopped || player.videoWidth === 0) return;
      busy = true;
      try {
        const { x, y, w, h } = request.region;
        canvas.width = Math.round(w * player.videoWidth);
        canvas.height = Math.round(h * player.videoHeight);
        context.drawImage(player, x * player.videoWidth, y * player.videoHeight, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
        const atMs = Date.now();
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        let jpeg: Uint8Array | undefined;
        if (request.pictures && atMs - lastPicture >= PICTURE_MS) {
          lastPicture = atMs;
          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
          if (blob) jpeg = new Uint8Array(await blob.arrayBuffer());
        }
        if (!stopped) window.coach.sendScreenFrame({ width: canvas.width, height: canvas.height, data: new Uint8Array(data.buffer), atMs, ...(jpeg && { jpeg }) });
      } finally {
        busy = false;
      }
    };
    timer = setInterval(() => void grab().catch(() => undefined), FRAME_MS);
  })().catch(ended);
  return stop;
}

/** Follows what the main process asks to capture, for as long as the window is open. */
export function followScreenCapture(): () => void {
  let stop: (() => void) | undefined;
  const apply = (request: ScreenCaptureRequest | undefined) => {
    stop?.();
    stop = request && captureScreen(request);
  };
  const off = window.coach.onScreenCapture(apply);
  void window.coach.screenStatus().then(({ capture }) => { if (capture && !stop) apply(capture); }, () => undefined);
  return () => {
    off();
    stop?.();
  };
}
