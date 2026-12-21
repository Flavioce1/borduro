/** Pocket delivers 80 ms frames at 24 kHz. Keep 30 ms before the first 10 ms window above -40 dBFS RMS. */
export function pocketTrim() {
  let quiet = new Float32Array();
  let started = false;
  return (samples: Float32Array) => {
    if (started) return samples;
    const frame = new Float32Array(quiet.length + samples.length);
    frame.set(quiet);
    frame.set(samples, quiet.length);
    for (let i = quiet.length; i + 240 <= frame.length; i += 240) {
      let energy = 0;
      for (let j = i; j < i + 240; j++) energy += frame[j]! ** 2;
      if (energy > 0.024) {
        started = true;
        return frame.subarray(Math.max(0, i - 720));
      }
    }
    quiet = frame.slice(-720);
    return undefined;
  };
}
