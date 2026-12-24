import path from "node:path";
import { createRequire } from "node:module";
import type { InferenceSession } from "onnxruntime-node";
import type { Tensor } from "../../src/screen/ocr";
import { readPicture, type Models } from "../../src/screen/read";
import type { ScreenWorkerReply, ScreenWorkerRequest } from "./screenReader";

/** Reads the text of a picture, in a process of its own: a crash there cannot take the app down. */

const port = process.parentPort;
const reply = (message: ScreenWorkerReply) => port.postMessage(message);
let ort: typeof import("onnxruntime-node");
let detector: InferenceSession;
let reader: InferenceSession;

async function run(session: InferenceSession, input: Tensor) {
  const output = await session.run({ [session.inputNames[0]!]: new ort.Tensor("float32", input.data, input.dims) });
  const tensor = output[session.outputNames[0]!]!;
  return { data: tensor.data as Float32Array, dims: tensor.dims };
}

const models: Models = { detect: (input) => run(detector, input), read: (input) => run(reader, input) };

port.on("message", ({ data }: { data: ScreenWorkerRequest }) => {
  void (async () => {
    try {
      if (data.type === "init") {
        ort = createRequire(import.meta.url)(data.addonPath);
        const session = (file: string) =>
          ort.InferenceSession.create(path.join(data.modelDir, file), { intraOpNumThreads: 2, interOpNumThreads: 1, executionProviders: ["cpu"], logSeverityLevel: 3 });
        detector = await session("det.onnx");
        reader = await session("rec.onnx");
        reply({ type: "ready" });
      } else {
        reply({ type: "tokens", tokens: await readPicture({ data: data.data, width: data.width, height: data.height, order: "rgba" }, data.game, models) });
      }
    } catch (error) {
      reply({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
  })();
});
