/** Compares the words of a transcript with what was said. What the parser makes of it is judged by scripts/question-eval. */

const UNITS: Record<string, number> = {
  zéro: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13,
  quatorze: 14, quinze: 15, seize: 16, zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = {
  vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, septante: 70, huitante: 80, nonante: 90, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const HUNDRED = new Set(["cent", "cents", "hundred"]);
const THOUSAND = new Set(["mille", "thousand"]);

/** Turns the numbers written in words into digits: "trois cent cinquante" and "three fifty" become 350. */
export function digits(words: readonly string[]): string[] {
  const out: string[] = [];
  let total = 0;
  let current: number | undefined;
  const flush = () => {
    if (current !== undefined || total > 0) out.push(String(total + (current ?? 0)));
    total = 0;
    current = undefined;
  };
  words.forEach((word, i) => {
    const next = words[i + 1] ?? "";
    const isNumber = (w: string) => w in UNITS || w in TENS || HUNDRED.has(w) || THOUSAND.has(w);
    if (THOUSAND.has(word)) {
      total += (current ?? 1) * 1000;
      current = undefined;
    } else if (HUNDRED.has(word)) {
      if (current !== undefined && current >= 10) flush();
      current = (current ?? 1) * 100;
    } else if (word in TENS) {
      const n = TENS[word]!;
      if (current !== undefined && current % 100 === 4 && n === 20 && words[i - 1] === "quatre") current += 76;
      else if (current === undefined) current = n;
      else if (current % 100 === 0) current += n;
      else if (current < 10 && !(words[i - 1]! in { un: 1, une: 1 })) current = current * 100 + n;
      else {
        flush();
        current = n;
      }
    } else if (word in UNITS) {
      const n = UNITS[word]!;
      const last = (current ?? 0) % 100;
      if (current === undefined) current = n;
      else if (last === 0 || (last >= 20 && last % 10 === 0 && (n < 10 || last === 60 || last === 80)) || (last === 10 && n >= 7 && n <= 9)) current += n;
      else if (last === 70 || last === 90) current += n;
      else if (current < 10 && n >= 10) current = current * 100 + n;
      else {
        flush();
        current = n;
      }
    } else if ((word === "et" || word === "and") && (current !== undefined || total > 0) && isNumber(next) && (current ?? 0) % 10 === 0) {
      // "vingt et un", "two hundred and fifty": still inside the number.
    } else if (word === "a" && HUNDRED.has(next)) {
      // "a hundred".
    } else {
      flush();
      out.push(word);
    }
  });
  flush();
  return out;
}

const SAME: Record<string, string> = {
  w: "watts", watt: "watts", kilomètre: "km", kilomètres: "km", kilometre: "km", kilometres: "km", kilometer: "km", kilometers: "km", kms: "km",
  min: "minutes", mins: "minutes", mn: "minutes", minute: "minutes", s: "s", sec: "seconds", secs: "seconds", second: "seconds", seconde: "seconds", secondes: "seconds",
};
const FILLERS = new Set(["euh", "uh", "um", "hum", "hmm", "hm", "er"]);

/** Lower case, no punctuation, numbers as digits, one spelling per unit; accents are kept. */
export function normalize(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/(?<!\d)(\d)[.,\s](?=\d{3}(?!\d))/g, "$1")
    .replace(/\b(?:f\s?t\s?p|r\s?p\s?m)\b/g, (letters) => letters.replace(/\s/g, ""))
    .replace(/\bv\s?o\s?(?:2|two|deux)\b/g, "vo2")
    .replace(/(\d)[.,](\d)/g, "$1 point $2")
    .replace(/(\d)(?=[a-zà-ÿ])/g, "$1 ")
    .replace(/%/g, " percent ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter((w) => w && !FILLERS.has(w))
    .map((w) => (w === "virgule" ? "point" : w));
  return digits(words).map((w) => SAME[w] ?? w);
}

export function editDistance(a: readonly string[], b: readonly string[]): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}
