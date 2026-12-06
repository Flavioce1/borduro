/**
 * Interface sounds, synthesized with the Web Audio API: no audio file ships with the app.
 * Short, quiet tones on one pentatonic scale (D major) so that any two of them sound right together.
 * They never talk over the coach: nothing starts while the voice speaks, and a sound already playing is cut.
 * Everything here is optional: without audio output, every call does nothing.
 */
import { isSpeaking, onSpeechActivity } from "../race/speech";

export type SfxName =
  | "tap"
  | "press"
  | "toggleOn"
  | "toggleOff"
  | "next"
  | "back"
  | "confirm"
  | "error"
  | "connect"
  | "countdown"
  | "go"
  | "partial"
  | "no"
  | "notice"
  | "alert"
  | "finish";

const NAMES: ReadonlySet<string> = new Set<SfxName>([
  "tap", "press", "toggleOn", "toggleOff", "next", "back", "confirm", "error",
  "connect", "countdown", "go", "partial", "no", "notice", "alert", "finish",
]);

/** D major pentatonic, in hertz. */
const NOTE = {
  D3: 146.83, A3: 220, D4: 293.66, E4: 329.63, Fs4: 369.99, A4: 440, B4: 493.88,
  D5: 587.33, E5: 659.25, Fs5: 739.99, A5: 880, B5: 987.77, D6: 1174.66,
} as const;

let enabled = true;
let volume = 0.4;
let context: AudioContext | undefined;
let bus: GainNode | undefined;
let duck: GainNode | undefined;
let unavailable = false;
let lastTapAt = 0;

/** A quiet default: the loudest setting stays below the coach's voice. */
const busGain = () => 0.55 * Math.pow(volume, 1.5);

function output(): { ctx: AudioContext; out: GainNode } | undefined {
  if (unavailable) return undefined;
  try {
    if (!context) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        unavailable = true;
        return undefined;
      }
      context = new Ctor({ latencyHint: "interactive" });
      bus = context.createGain();
      duck = context.createGain();
      // A gentle limiter: two sounds at once never clip.
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -14;
      limiter.ratio.value = 6;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.12;
      bus.connect(duck).connect(limiter).connect(context.destination);
      bus.gain.value = busGain();
      onSpeechActivity((speaking) => setDucked(speaking));
    }
    if (context.state === "suspended") void context.resume().catch(() => undefined);
    return bus ? { ctx: context, out: bus } : undefined;
  } catch {
    unavailable = true;
    return undefined;
  }
}

/** Cuts what is playing when the coach starts speaking, and opens again shortly after it stops. */
function setDucked(ducked: boolean): void {
  if (!context || !duck) return;
  try {
    const now = context.currentTime;
    duck.gain.cancelScheduledValues(now);
    duck.gain.setTargetAtTime(ducked ? 0 : 1, now + (ducked ? 0 : 0.15), ducked ? 0.02 : 0.05);
  } catch {
    // Optional
  }
}

interface Tone {
  freq: number;
  /** Glides to this frequency over the tone. */
  to?: number;
  /** Start, in seconds from now. */
  at?: number;
  /** Length of the decay, in seconds. */
  dur: number;
  gain: number;
  type?: OscillatorType;
  attack?: number;
}

/** One enveloped oscillator: a fast attack, an exponential decay. */
function tone(ctx: AudioContext, out: AudioNode, { freq, to, at = 0, dur, gain, type = "sine", attack = 0.004 }: Tone): void {
  const start = ctx.currentTime + 0.01 + at;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, start + dur);
  env.gain.setValueAtTime(0.0001, start);
  env.gain.exponentialRampToValueAtTime(gain, start + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, start + attack + dur);
  osc.connect(env).connect(out);
  osc.start(start);
  osc.stop(start + attack + dur + 0.03);
}

/** A small bell: the note, a quiet octave and an inharmonic partial that dies quickly. */
function bell(ctx: AudioContext, out: AudioNode, freq: number, at: number, dur: number, gain: number): void {
  tone(ctx, out, { freq, at, dur, gain });
  tone(ctx, out, { freq: freq * 2, at, dur: dur * 0.55, gain: gain * 0.22 });
  tone(ctx, out, { freq: freq * 2.76, at, dur: dur * 0.22, gain: gain * 0.1 });
}

const SOUNDS: Record<SfxName, (ctx: AudioContext, out: AudioNode) => void> = {
  tap: (ctx, out) => tone(ctx, out, { freq: 1320, to: 880, dur: 0.035, gain: 0.16, type: "triangle", attack: 0.002 }),
  press: (ctx, out) => {
    tone(ctx, out, { freq: NOTE.A4, to: NOTE.D4, dur: 0.07, gain: 0.3, type: "triangle", attack: 0.002 });
    tone(ctx, out, { freq: NOTE.D5, dur: 0.11, gain: 0.12, at: 0.012 });
  },
  toggleOn: (ctx, out) => {
    tone(ctx, out, { freq: NOTE.A4, dur: 0.06, gain: 0.24, type: "triangle" });
    tone(ctx, out, { freq: NOTE.D5, dur: 0.1, gain: 0.26, type: "triangle", at: 0.055 });
  },
  toggleOff: (ctx, out) => {
    tone(ctx, out, { freq: NOTE.D5, dur: 0.06, gain: 0.22, type: "triangle" });
    tone(ctx, out, { freq: NOTE.A4, dur: 0.1, gain: 0.2, type: "triangle", at: 0.055 });
  },
  next: (ctx, out) => {
    tone(ctx, out, { freq: NOTE.Fs4, dur: 0.07, gain: 0.22, type: "triangle" });
    tone(ctx, out, { freq: NOTE.B4, dur: 0.12, gain: 0.22, at: 0.06 });
  },
  back: (ctx, out) => {
    tone(ctx, out, { freq: NOTE.B4, dur: 0.07, gain: 0.2, type: "triangle" });
    tone(ctx, out, { freq: NOTE.Fs4, dur: 0.12, gain: 0.18, at: 0.06 });
  },
  confirm: (ctx, out) => {
    bell(ctx, out, NOTE.D5, 0, 0.22, 0.28);
    bell(ctx, out, NOTE.A5, 0.08, 0.34, 0.26);
  },
  error: (ctx, out) => {
    tone(ctx, out, { freq: NOTE.E4, to: NOTE.D4, dur: 0.12, gain: 0.3, type: "triangle" });
    tone(ctx, out, { freq: NOTE.D4, to: NOTE.A3, dur: 0.2, gain: 0.3, type: "triangle", at: 0.13 });
  },
  connect: (ctx, out) => {
    bell(ctx, out, NOTE.D5, 0, 0.16, 0.22);
    bell(ctx, out, NOTE.Fs5, 0.07, 0.16, 0.22);
    bell(ctx, out, NOTE.A5, 0.14, 0.4, 0.26);
  },
  // Three ticks, then the high note that opens the race.
  countdown: (ctx, out) => {
    for (let i = 0; i < 3; i++) tone(ctx, out, { freq: NOTE.A4, dur: 0.09, gain: 0.3, type: "triangle", at: i * 0.22 });
    bell(ctx, out, NOTE.D6, 0.66, 0.7, 0.34);
    tone(ctx, out, { freq: NOTE.D5, dur: 0.6, gain: 0.14, at: 0.66 });
  },
  go: (ctx, out) => {
    bell(ctx, out, NOTE.D5, 0, 0.14, 0.26);
    bell(ctx, out, NOTE.A5, 0.07, 0.16, 0.28);
    bell(ctx, out, NOTE.D6, 0.14, 0.5, 0.3);
  },
  partial: (ctx, out) => {
    bell(ctx, out, NOTE.E5, 0, 0.18, 0.26);
    bell(ctx, out, NOTE.E5, 0.14, 0.4, 0.22);
  },
  no: (ctx, out) => {
    tone(ctx, out, { freq: NOTE.A4, dur: 0.16, gain: 0.32, type: "triangle", attack: 0.008 });
    tone(ctx, out, { freq: NOTE.Fs4, to: NOTE.D4, dur: 0.42, gain: 0.3, type: "triangle", attack: 0.008, at: 0.15 });
  },
  notice: (ctx, out) => bell(ctx, out, NOTE.B4, 0, 0.26, 0.2),
  // The coach is about to speak without being asked: two high bells, short enough to end before the voice starts.
  alert: (ctx, out) => {
    bell(ctx, out, NOTE.Fs5, 0, 0.12, 0.24);
    bell(ctx, out, NOTE.B5, 0.1, 0.2, 0.26);
  },
  finish: (ctx, out) => {
    const rise = [NOTE.D4, NOTE.A4, NOTE.D5, NOTE.Fs5, NOTE.A5];
    rise.forEach((freq, i) => bell(ctx, out, freq, i * 0.085, 0.3, 0.2));
    bell(ctx, out, NOTE.D6, 0.44, 1.1, 0.3);
    tone(ctx, out, { freq: NOTE.D3, dur: 0.9, gain: 0.18, at: 0.44, attack: 0.02 });
  },
};

/** Settings: sounds on or off, and their volume from 0 to 1. */
export function configureSfx(options: { enabled: boolean; volume: number }): void {
  enabled = options.enabled;
  volume = Math.max(0, Math.min(1, options.volume));
  if (!context || !bus) return;
  try {
    bus.gain.setTargetAtTime(busGain(), context.currentTime, 0.02);
  } catch {
    // Optional
  }
}

/** Plays a sound, unless sounds are off, the coach is speaking, or there is no audio output. */
export function playSfx(name: SfxName): void {
  if (!enabled || volume <= 0 || isSpeaking()) return;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  if (name === "tap") {
    // A burst of clicks plays one tick, not a rattle.
    const now = Date.now();
    if (now - lastTapAt < 60) return;
    lastTapAt = now;
  }
  const audio = output();
  if (!audio) return;
  try {
    SOUNDS[name](audio.ctx, audio.out);
  } catch {
    // A sound that fails must never break the interface.
  }
}

/** The sound of a click, read from the control itself: `data-sfx="name"` or its role. */
function soundFor(target: EventTarget | null): SfxName | undefined {
  if (!(target instanceof Element)) return undefined;
  const control = target.closest("[data-sfx], button, [role=switch], summary");
  if (!control) return undefined;
  if ((control as HTMLButtonElement).disabled || control.getAttribute("aria-disabled") === "true") return undefined;
  const explicit = control.getAttribute("data-sfx");
  if (explicit) return NAMES.has(explicit) ? (explicit as SfxName) : undefined;
  if (control.getAttribute("role") === "switch") return control.getAttribute("aria-checked") === "true" ? "toggleOff" : "toggleOn";
  if (control.getAttribute("role") === "radio") return control.getAttribute("aria-checked") === "true" ? undefined : "tap";
  if (control.hasAttribute("aria-pressed")) return control.getAttribute("aria-pressed") === "true" ? "toggleOff" : "toggleOn";
  if (control.getAttribute("type") === "submit" || control.getAttribute("data-variant") === "default") return "press";
  return "tap";
}

/** Gives every button its click sound through one listener on the document. Returns the function that removes it. */
export function installClickSounds(): () => void {
  // Capture phase: the control still shows the state it had before the click.
  const onClick = (event: MouseEvent) => {
    const name = soundFor(event.target);
    if (name) playSfx(name);
  };
  document.addEventListener("click", onClick, true);
  return () => document.removeEventListener("click", onClick, true);
}
