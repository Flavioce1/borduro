/** Messages between the main process and the neural voice utility process (./neuralVoiceWorker.ts). */

export type WorkerRequest =
  | { type: "init"; addonPath: string; modelDir: string; numThreads: number }
  | { type: "synthesize"; id: number; text: string; language: string; sid: number; numSteps: number; speed: number };

export type WorkerReply =
  | { type: "ready"; sampleRate: number; loadMs: number }
  | { type: "audio"; id: number; samples: Float32Array; sampleRate: number; ms: number }
  | { type: "error"; id?: number; message: string };
