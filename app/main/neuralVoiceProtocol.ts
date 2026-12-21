/** Both utility processes share startup and error handling. Only Pocket streams. */
export type WorkerRequest =
  | { type: "init"; addonPath: string; modelDir: string; numThreads: number; voice?: string }
  | { type: "synthesize"; id: number; text: string; language: string; sid: number; numSteps: number; speed: number }
  | { type: "synthesize"; id: number; text: string; language: string; voice: string }
  | { type: "cancel"; id: number };

export type WorkerReply =
  | { type: "ready"; sampleRate: number; loadMs: number }
  | { type: "audio"; id: number; samples: Float32Array; sampleRate: number; ms: number }
  | { type: "chunk"; id: number; samples: Float32Array }
  | { type: "end"; id: number }
  | { type: "error"; id?: number; message: string };
