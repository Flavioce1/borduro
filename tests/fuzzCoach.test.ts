import { describe, expect, it } from "vitest";
import { AnswerReader } from "../app/renderer/src/race/answerReader";
import type { Exchange } from "../app/renderer/src/race/questions";
import { prepareAnswer } from "../src/coach/answer";
import { figuresIn } from "../src/coach/figures";
import { faithful, faithfulSoFar } from "../src/coach/guard";
import type { Language } from "../src/coach/language";
import { spellNumbers } from "../src/coach/numberWords";
import { buildMessage } from "../src/coach/prompt";
import { validateCoachRequest } from "../src/coach/request";
import { splitSentences } from "../src/coach/speechChunks";
import { toSpokenText } from "../src/coach/spoken";
import { expectGoodFrench } from "./fixtures/goodFrench";
import { forSeeds, type Random } from "./fixtures/random";
import { QUESTIONS, randomContext } from "./fixtures/randomContext";

const NOT_A_FIGURE = /NaN|undefined|Infinity|null|\[object/;

/** What the figures of a text say. "One" is left out, it is not always a figure ("one more push"), and so is a lost second. */
const said = (text: string) =>
  figuresIn(text).filter((f) => f.said !== 1).map((f) => `${f.unit === "s" && f.value > 60 ? Math.floor(f.value / 60) * 60 : Number(f.value.toFixed(6))} ${f.unit ?? ""}`);

/** The voice must say the figures shown, whichever voice reads them. */
function expectSameFigures(text: string, language: Language) {
  const spoken = toSpokenText(text, language);
  expect(said(spoken), spoken).toEqual(said(text));
  const words = spellNumbers(spoken, language);
  expect(said(words), words).toEqual(said(text));
}

describe("the coach at any moment of any ride", () => {
  it("computes an answer that says what its facts say, on the screen, aloud and to the server", async () => {
    await forSeeds(250, (r) => {
      const context = randomContext(r);
      const language = context.language as Language;
      const answer = prepareAnswer(r.pick(QUESTIONS), context);
      const text = answer.kind === "ready" ? answer.quickText : answer.text;
      expect(text).not.toMatch(NOT_A_FIGURE);
      expect(text).not.toMatch(/\b0 (?:s|min)\b/);
      expectSameFigures(text, language);
      if (language === "fr") expectGoodFrench(text);
      if (answer.kind !== "ready") return;
      // The race window shows the verdict as a title, and drops the text up to its first colon.
      const [, yes, partly, no] = /^(?:(Yes|Oui)|(Partly|Limite)|(No|Non)) ?: /.exec(text) ?? [];
      expect(yes ? "go" : partly ? "partial" : no ? "no" : undefined, text).toBe(answer.verdict);
      const { request } = answer;
      expect(buildMessage(request)).not.toMatch(NOT_A_FIGURE);
      expect(faithful(text, request), text).toBe(true);
      const received = validateCoachRequest(JSON.parse(JSON.stringify(request)));
      expect(buildMessage(received)).toBe(buildMessage(request));
    });
  });
});

describe("figures read aloud", () => {
  const UNITS = ["W", "W/kg", "%", "min", "s", "h", "km", "m", "km/h", "bpm", "kJ"];

  /** A figure as a model may write it, in either language. */
  function figure(r: Random): string {
    const n = r.int(2, 999);
    return r.pick([
      () => String(n),
      () => String(r.int(1000, 99_999)),
      () => `${r.int(1, 99)}${r.pick([",", " ", "\u00a0", "\u202f"])}${String(n).padStart(3, "0")}`,
      () => `${r.int(0, 99)}${r.pick([".", ","])}${r.pick([String(r.int(1, 9)), String(r.int(1, 99)).padStart(2, "0")])}`,
      () => `${n}–${n + r.int(1, 500)}`,
    ])();
  }

  it("are the figures written", async () => {
    await forSeeds(3000, (r) => {
      const text = `${r.pick(["Hold", "Tiens"])} ${figure(r)}${r.pick(["", " ", "\u00a0"])}${r.pick(UNITS)}.`;
      expectSameFigures(text, r.pick(["en", "fr"]));
    });
  });

  it("are read as people say them", () => {
    const aloud = (text: string, language: Language) => spellNumbers(toSpokenText(text, language), language);
    expect(aloud("Zone 2 is 45–61 W.", "en")).toBe("Zone two is forty-five to sixty-one watts.");
    expect(aloud("La zone 2, c'est 45–61 W.", "fr")).toBe("La zone deux, c'est quarante-cinq à soixante et un watts.");
    expect(aloud("Hold it for 1:30, then 0:45.", "en")).toBe("Hold it for one minute thirty, then forty-five seconds.");
    expect(aloud("Encore 21 min 1 s, dans 1 200 m.", "fr")).toBe("Encore vingt et une minutes une seconde, dans mille deux cents mètres.");
    expect(aloud("Rien sur les 10 prochains km.", "fr")).toBe("Rien sur les dix prochains kilomètres.");
  });
});

describe("an answer read while it is written", () => {
  /** Reads an answer that arrives in these pieces, and returns what the voice was given after each one. */
  function listen(pieces: string[], final: string, soFar: (streamed: string) => string | undefined) {
    const readings: string[][] = [];
    const reader = new AnswerReader(() => {
      const reading: string[] = [];
      readings.push(reading);
      return { add: (text) => void reading.push(text), end: () => void reading.push("end") };
    });
    const exchange: Exchange = { at: 0, atMs: 1000, question: "?", quickText: "Computed answer." };
    const heard: string[] = [];
    let streamed = "";
    for (const piece of pieces) {
      streamed += piece;
      const text = soFar(streamed);
      if (text) exchange.text = text;
      reader.follow(exchange, 2000);
      heard.push((readings.at(-1) ?? []).join(""));
    }
    exchange.text = final;
    exchange.ms = 900;
    reader.follow(exchange, 2000);
    return { readings, heard };
  }

  it("is read once, whole, and each sentence as soon as the next one starts", async () => {
    const SENTENCES = ["Yes.", "Go now!", "Hold it.", "Save some for the line…", "Ready?", "« Vas-y ! »", "Tu tiens !", "No: ease off."];
    await forSeeds(250, async (r) => {
      const sentences = Array.from({ length: r.int(1, 5) }, () => r.pick(SENTENCES));
      const text = sentences.reduce((all, s) => `${all}${r.pick([" ", " ", "\n", "\n\n", "  "])}${s}`);
      const pieces: string[] = [];
      for (let i = 0; i < text.length; ) pieces.push(text.slice(i, (i += r.int(1, 12))));
      const answer = prepareAnswer("how am I doing?", { ...randomContext(r), power: { status: "ok", value: 200 }, rider: undefined });
      if (answer.kind !== "ready") throw new Error(answer.text);
      const { readings, heard } = listen(pieces, text, (streamed) => faithfulSoFar(streamed, answer.request));
      expect(readings).toHaveLength(1);
      expect(readings[0]?.join("")).toBe(`${text}end`);
      let streamed = "";
      pieces.forEach((piece, i) => {
        streamed += piece;
        expect(splitSentences(heard[i] ?? "")).toEqual(splitSentences(streamed).slice(0, -1));
      });
    });
  });
});
