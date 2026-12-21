import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface FakeUtterance {
  text: string;
  lang: string;
  rate: number;
  voice?: SpeechSynthesisVoice;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

function fakeSynth(options: { speaking?: boolean; pending?: boolean } = {}) {
  const spoken: FakeUtterance[] = [];
  const cancel = vi.fn();
  const synth = {
    speaking: options.speaking ?? false,
    pending: options.pending ?? false,
    getVoices: () => [] as SpeechSynthesisVoice[],
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    cancel,
    speak: (utterance: FakeUtterance) => {
      spoken.push(utterance);
    },
  };
  return { synth, spoken, cancel };
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

const capFor = (text: string) => 1500 + (text.length * 90) / 1.04 + 3000;

describe("system voice hard cap", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        text: string;
        lang = "";
        rate = 1;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(text: string) {
          this.text = text;
        }
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("cancels a wedged utterance and frees the queue when speaking stays true with no end event", async () => {
    const fake = fakeSynth({ speaking: false });
    fake.synth.speak = (utterance) => {
      fake.spoken.push(utterance);
      fake.synth.speaking = true;
    };
    vi.stubGlobal("window", { speechSynthesis: fake.synth });

    const { isSpeaking, onSpeechActivity, speak } = await import("../app/renderer/src/race/speech");
    const activity: boolean[] = [];
    const off = onSpeechActivity((speaking) => activity.push(speaking));

    const text = "Push now.";
    speak(text);
    await flushMicrotasks();
    expect(fake.spoken).toHaveLength(1);
    expect(isSpeaking()).toBe(true);

    const cap = Math.floor(capFor(text));
    await vi.advanceTimersByTimeAsync(cap - 10);
    expect(isSpeaking()).toBe(true);
    expect(fake.cancel).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(20);
    expect(fake.cancel).toHaveBeenCalledOnce();
    expect(isSpeaking()).toBe(false);
    expect(activity).toEqual([true, false]);
    off();
  });

  it("cancels and frees the queue when pending stays true forever", async () => {
    const fake = fakeSynth({ pending: false });
    fake.synth.speak = (utterance) => {
      fake.spoken.push(utterance);
      fake.synth.pending = true;
    };
    vi.stubGlobal("window", { speechSynthesis: fake.synth });

    const { isSpeaking, speak } = await import("../app/renderer/src/race/speech");
    const text = "Hold the wheel.";
    speak(text);
    await flushMicrotasks();

    await vi.advanceTimersByTimeAsync(Math.ceil(capFor(text)));
    expect(fake.cancel).toHaveBeenCalledOnce();
    expect(isSpeaking()).toBe(false);
  });

  it("scales the cap with the length of the phrase", async () => {
    const fake = fakeSynth();
    fake.synth.speak = (utterance) => {
      fake.spoken.push(utterance);
      fake.synth.speaking = true;
    };
    vi.stubGlobal("window", { speechSynthesis: fake.synth });

    const { isSpeaking, speak } = await import("../app/renderer/src/race/speech");
    const shortText = "Go!";
    const longText = "Stay tucked on the wheel until the steep pitch flattens out ahead.";

    speak(longText);
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(Math.ceil(capFor(shortText)) + 500);
    expect(isSpeaking()).toBe(true);
    expect(fake.cancel).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(Math.ceil(capFor(longText) - capFor(shortText)));
    expect(fake.cancel).toHaveBeenCalledOnce();
    expect(isSpeaking()).toBe(false);
  });

  it("moves on to the next sentence after a wedged sentence hits the cap", async () => {
    const fake = fakeSynth();
    fake.synth.speak = (utterance) => {
      fake.spoken.push(utterance);
      fake.synth.speaking = true;
    };
    vi.stubGlobal("window", { speechSynthesis: fake.synth });

    const { isSpeaking, speak } = await import("../app/renderer/src/race/speech");
    const first = "First part.";
    speak(`${first} Second part.`);
    await flushMicrotasks();
    expect(fake.spoken.map((u) => u.text)).toEqual([first]);

    await vi.advanceTimersByTimeAsync(Math.ceil(capFor(first)));
    await flushMicrotasks();
    expect(fake.spoken.map((u) => u.text)).toEqual([first, "Second part."]);
    expect(isSpeaking()).toBe(true);

    fake.spoken[1]!.onend?.();
    await flushMicrotasks();
    expect(isSpeaking()).toBe(false);
  });

  it("does not cancel when the utterance finishes normally", async () => {
    const fake = fakeSynth();
    fake.synth.speak = (utterance) => {
      fake.spoken.push(utterance);
      fake.synth.speaking = true;
    };
    vi.stubGlobal("window", { speechSynthesis: fake.synth });

    const { isSpeaking, speak } = await import("../app/renderer/src/race/speech");
    const text = "Easy pace.";
    speak(text);
    await flushMicrotasks();

    fake.synth.speaking = false;
    fake.spoken[0]!.onend?.();
    await flushMicrotasks();
    expect(isSpeaking()).toBe(false);

    await vi.advanceTimersByTimeAsync(Math.ceil(capFor(text)) + 1000);
    expect(fake.cancel).not.toHaveBeenCalled();
  });
});
