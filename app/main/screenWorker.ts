import path from "node:path";
import { createRequire } from "node:module";
import type { InferenceSession } from "onnxruntime-node";
import { OCR_CHARACTERS } from "../../src/screen/characters";
import { boxesFromMap, decodeText, detectorInput, readerInput, toTokens, wideBlanks, type Bitmap, type Tensor, type Token } from "../../src/screen/ocr";
import type { ScreenWorkerReply, ScreenWorkerRequest } from "./screenReader";

/** Reads the text of a picture, in a process of its own: a crash there cannot take the app down. */

const port = process.parentPort;
const reply = (message: ScreenWorkerReply) => port.postMessage(message);
/** More text than any display holds: the picture is something else (a menu, a map), not worth the time. */
const MAX_BOXES = 40;

let ort: typeof import("onnxruntime-node");
let detector: InferenceSession;
let reader: InferenceSession;

async function run(session: InferenceSession, input: Tensor) {
  const output = await session.run({ [session.inputNames[0]!]: new ort.Tensor("float32", input.data, input.dims) });
  const tensor = output[session.outputNames[0]!]!;
  return { data: tensor.data as Float32Array, dims: tensor.dims };
}

async function read(image: Bitmap): Promise<Token[]> {
  const whole = { x: 0, y: 0, w: image.width, h: image.height };
  const map = await run(detector, detectorInput(image, whole));
  const boxes = boxesFromMap(map.data, map.dims[3]!, map.dims[2]!, whole).slice(0, MAX_BOXES);
  const tokens: Token[] = [];
  for (const box of boxes) {
    const line = await run(reader, readerInput(image, box));
    tokens.push(...toTokens(decodeText(line.data, line.dims[1]!, line.dims[2]!, OCR_CHARACTERS, wideBlanks(image, box)), box, image));
  }
  return tokens;
}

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
        reply({ type: "tokens", tokens: await read({ data: data.data, width: data.width, height: data.height, order: "rgba" }) });
      }
    } catch (error) {
      reply({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
  })();
});
