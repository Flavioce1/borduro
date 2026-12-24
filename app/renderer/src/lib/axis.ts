/** A round step for a value axis: `lines` gridlines or so, on values a rider reads at a glance. */
export function axisStep(max: number, lines = 4): number {
  const rough = max / lines;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const unit = rough / magnitude;
  return (unit >= 5 ? 5 : unit >= 2.5 ? 2.5 : unit >= 2 ? 2 : 1) * magnitude;
}

/** Round axis values around the data, in about `parts` intervals: at least one, for a curve that never moves. */
export function axis(min: number, max: number, parts: number): number[] {
  const rough = Math.max(1, (max - min) / parts);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = ([1, 2, 5, 10].find((unit) => unit * magnitude >= rough) ?? 10) * magnitude;
  const ticks: number[] = [];
  for (let value = Math.floor(min / step) * step; ; value += step) {
    ticks.push(value);
    if (value >= max && ticks.length > 1) return ticks;
  }
}
