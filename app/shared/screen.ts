import type { GameApp } from "../../src/game/running";
import type { Region, ScreenGame } from "../../src/screen/display";
import type { ScreenReading } from "../../src/screen/tracker";
import type { NeuralModelSpec } from "./neuralVoice";

/** Reading the numbers shown by Rouvy and MyWhoosh, on this computer: shared by the main process and the interface. */

/**
 * PP-OCRv5 mobile (PaddlePaddle, Apache-2.0): one model finds the text, the other reads it. They run on the ONNX
 * Runtime already shipped for the Pocket voice.
 */
export const SCREEN_MODEL: NeuralModelSpec = {
  id: "pp-ocrv5-mobile-en",
  baseUrl: "https://huggingface.co/PaddlePaddle/",
  files: [
    {
      name: "det.onnx",
      url: "https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.onnx",
      size: 4_826_518,
      sha256: "a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d",
    },
    {
      name: "rec.onnx",
      url: "https://huggingface.co/PaddlePaddle/en_PP-OCRv5_mobile_rec_onnx/resolve/3fafbc3b5dcf93dd72add9f48368be8a3a2cd33b/inference.onnx",
      size: 7_848_423,
      sha256: "b5f833dfc5d0eb71da397b4efa06ebeee9b431b690a47d6af40d77d8eabc557f",
    },
  ],
};
export const SCREEN_MODEL_MB = Math.round(SCREEN_MODEL.files.reduce((sum, file) => sum + file.size, 0) / 1e6);

export type ScreenState =
  /** Off, or the game running is not one read on screen. */
  | "idle"
  | "needs-model"
  | "downloading"
  | "download-failed"
  /** This system has no reader (no ONNX Runtime for it), or it stopped working. */
  | "unavailable"
  /** macOS has not allowed Borduro to see the game's window. */
  | "needs-permission"
  | "no-window"
  /** The window is captured, its numbers are not found (menu, pause, unknown layout). */
  | "searching"
  | "reading";

export interface ScreenStatus {
  /** The app detected, whether or not its screen is read. */
  game?: GameApp;
  state: ScreenState;
  /** Download progress, 0 to 100. */
  percent?: number;
  /** Why the download failed. */
  downloadError?: string;
}

/** Asks the interface to capture one window, and only one part of it. */
export interface ScreenCaptureRequest {
  sourceId: string;
  game: ScreenGame;
  region: Region;
  /** Test recording: a picture of that part is kept from time to time, next to the numbers read. */
  pictures: boolean;
}

/** One picture of that part of the window. */
export interface ScreenFrame {
  width: number;
  height: number;
  /** RGBA pixels. */
  data: Uint8Array;
  atMs: number;
  /** Test recording only. */
  jpeg?: Uint8Array;
}

/** Address of the icon of each game found on this computer. */
export type GameIconUrls = Partial<Record<GameApp, string>>;

export type { ScreenReading };
