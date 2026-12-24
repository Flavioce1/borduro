/** A round step for a value axis: `lines` gridlines or so, on values a rider reads at a glance. */
export function axisStep(max: number, lines = 4): number {
  const rough = max / lines;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const unit = rough / magnitude;
  return (unit >= 5 ? 5 : unit >= 2.5 ? 2.5 : unit >= 2 ? 2 : 1) * magnitude;
}
