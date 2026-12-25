/** An hour or more, as people say it: 14 850 s is "4 h 7 min", not "247 min 30 s". The seconds are left out. */
export function hoursAndMinutes(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest > 0 ? ` ${rest} min` : ""}`;
}
