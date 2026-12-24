/**
 * Writes the numbers of a spoken question in digits: the reverse of numberWords.ts.
 *
 * Speech recognition writes "320 watts" most of the time and "trois cent vingt watts" or "two minutes" the rest of
 * the time. The rules of questions.ts read digits only, so every number goes through here first. French and English
 * are both read whatever the language setting, like the rest of the question.
 *
 * figures.ts also reads numbers in words, for another job: it finds the figures of a sentence the model wrote, with
 * their unit, to compare them with the facts. Here the text stays a text, without accents and with its mistakes.
 */

/** Text in lower case without accents: "Accélère" and "accelere" are then the same word, and \b works in French. */
export const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/œ/g, "oe").replace(/[‘’ʼ]/g, "'");

const table = (words: string, first = 0) => new Map(words.split(" ").map((word, i) => [word, first + i] as const));

const EN_BELOW_20 = table("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen");
const EN_TENS = new Map([...table("twenty thirty forty fifty sixty seventy eighty ninety", 2)].map(([word, n]) => [word, n * 10] as const).concat([["fourty", 40]]));
const FR_BELOW_17 = new Map([...table("zero un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize"), ["une", 1] as const]);
const FR_TENS = new Map([
  ["vingt", 20], ["trente", 30], ["quarante", 40], ["cinquante", 50], ["soixante", 60],
  // Belgium and Switzerland.
  ["septante", 70], ["huitante", 80], ["octante", 80], ["nonante", 90],
]);

/** A number read from the words at `at`, and where the next word is. */
interface Read {
  value: number;
  next: number;
}
type Words = readonly string[];
type Reader = (words: Words, at: number) => Read | undefined;

/** Reads `more` after `head` when it is there: "cent" then "vingt". */
function plus(words: Words, head: Read, more: Reader): Read {
  const rest = more(words, head.next);
  return rest && rest.value > 0 ? { value: head.value + rest.value, next: rest.next } : head;
}

const lookup = (map: ReadonlyMap<string, number>, words: Words, at: number): Read | undefined => {
  const value = map.get(words[at] ?? "");
  return value === undefined ? undefined : { value, next: at + 1 };
};

const frUnit: Reader = (words, at) => {
  const unit = lookup(FR_BELOW_17, words, at);
  return unit && unit.value >= 1 && unit.value <= 9 ? unit : undefined;
};

const frBelow20: Reader = (words, at) => {
  const n = lookup(FR_BELOW_17, words, at);
  if (n?.value !== 10) return n;
  const unit = frUnit(words, n.next);
  return unit && unit.value >= 7 ? { value: 10 + unit.value, next: unit.next } : n;
};

const frBelow100: Reader = (words, at) => {
  if (words[at] === "quatre" && /^vingts?$/.test(words[at + 1] ?? "")) return plus(words, { value: 80, next: at + 2 }, frBelow20);
  const tens = lookup(FR_TENS, words, at);
  if (!tens) return frBelow20(words, at);
  // "vingt et un", "soixante et onze".
  if (words[tens.next] === "et" && /^(?:une?|onze)$/.test(words[tens.next + 1] ?? "")) {
    return { value: tens.value + (words[tens.next + 1] === "onze" ? 11 : 1), next: tens.next + 2 };
  }
  return plus(words, tens, tens.value === 60 ? frBelow20 : frUnit);
};

const frBelow1000: Reader = (words, at) => {
  const isHundred = (i: number) => /^cents?$/.test(words[i] ?? "");
  if (words[at] === "cent") return plus(words, { value: 100, next: at + 1 }, frBelow100);
  const unit = frUnit(words, at);
  if (unit && unit.value > 1 && isHundred(unit.next)) return plus(words, { value: unit.value * 100, next: unit.next + 1 }, frBelow100);
  return frBelow100(words, at);
};

const french: Reader = (words, at) => {
  if (words[at] === "mille") return plus(words, { value: 1000, next: at + 1 }, frBelow1000);
  const head = frBelow1000(words, at);
  if (head && head.value > 1 && words[head.next] === "mille") return plus(words, { value: head.value * 1000, next: head.next + 1 }, frBelow1000);
  return head;
};

const enBelow100: Reader = (words, at) => {
  const tens = lookup(EN_TENS, words, at);
  if (!tens) return lookup(EN_BELOW_20, words, at);
  const unit = lookup(EN_BELOW_20, words, tens.next);
  return unit && unit.value >= 1 && unit.value <= 9 ? { value: tens.value + unit.value, next: unit.next } : tens;
};

const enBelow1000: Reader = (words, at) => {
  const head = words[at] === "a" ? { value: 1, next: at + 1 } : enBelow100(words, at);
  if (head && head.value >= 1 && head.value <= 19 && words[head.next] === "hundred") {
    const hundreds = { value: head.value * 100, next: head.next + 1 };
    const after = words[hundreds.next] === "and" ? { ...hundreds, next: hundreds.next + 1 } : hundreds;
    const whole = plus(words, after, enBelow100);
    return whole === after ? hundreds : whole;
  }
  if (words[at] === "a") return undefined;
  // Watts are said in two parts: "three twenty" is 320, "two oh five" is 205.
  if (head && head.value >= 1 && head.value <= 9) {
    const unit = /^(?:oh|o)$/.test(words[head.next] ?? "") ? lookup(EN_BELOW_20, words, head.next + 1) : undefined;
    if (unit && unit.value <= 9) return { value: head.value * 100 + unit.value, next: unit.next };
    const rest = enBelow100(words, head.next);
    if (rest && rest.value >= 10) return { value: head.value * 100 + rest.value, next: rest.next };
  }
  return head;
};

const english: Reader = (words, at) => {
  const head = enBelow1000(words, at) ?? (words[at] === "a" && words[at + 1] === "thousand" ? { value: 1, next: at + 1 } : undefined);
  if (head && head.value >= 1 && words[head.next] === "thousand") return plus(words, { value: head.value * 1000, next: head.next + 1 }, enBelow1000);
  return head;
};

/** "quatre virgule cinq", "four point five": the digits after the mark, as said ("vingt-cinq" is .25, "zero cinq" .05). */
function fraction(words: Words, at: number, mark: RegExp, read: Reader): { digits: string; next: number } | undefined {
  if (!mark.test(words[at] ?? "")) return undefined;
  let digits = "";
  let next = at + 1;
  for (let part = read(words, next); part && part.value < 100 && digits.length < 3; part = read(words, next)) {
    digits += part.value;
    next = part.next;
  }
  return digits ? { digits, next } : undefined;
}

/** What follows "one", "un" or "a" when it counts something ("one minute") rather than names it ("the one ahead"). */
const COUNTED = /^(?:min(?:ute)?s?|mn|sec(?:ond)?e?s?|h(?:our|eure)?s?|km|k|kilomet(?:er|re)s?|bornes?|miles?|kays?)$/;

/**
 * The text in plain form (see `plain`) with its numbers in digits. "One" and "un" alone stay words unless a unit
 * follows. Two numbers said in a row stay two numbers ("deux trois minutes" is "2 3 minutes").
 */
export function writeNumbers(text: string): string {
  // Words and what separates them, in turns: only spaces and hyphens hold a number together.
  const pieces = plain(text).split(/([a-z]+)/);
  const words = pieces.filter((_, i) => i % 2 === 1);
  const joins = (i: number) => /^(?:\s+|\s*-\s*)$/.test(pieces[2 * i] ?? "");
  let out = pieces[0] ?? "";
  for (let i = 0; i < words.length; ) {
    // The words that could belong to the same number.
    let end = i + 1;
    while (end < words.length && joins(end)) end++;
    const run = words.slice(i, end);
    const best = longest(run);
    if (best) {
      out += best.text;
      i += best.next;
    } else {
      out += words[i];
      i++;
    }
    out += pieces[2 * i] ?? "";
  }
  return out;
}

function longest(run: Words): { text: string; next: number } | undefined {
  const reads = ([[french, /^(?:virgule|point)$/], [english, /^point$/]] as const).flatMap(([read, mark]) => {
    const whole = read(run, 0);
    if (!whole) return [];
    const part = fraction(run, whole.next, mark, read);
    return [{ text: part ? `${whole.value}.${part.digits}` : String(whole.value), next: part?.next ?? whole.next }];
  });
  const best = reads.sort((a, b) => b.next - a.next)[0];
  const article = /^(?:a|an|one|une?)$/.test(run[0] ?? "") && (!best || best.next === 1);
  if (article) return COUNTED.test(run[1] ?? "") ? { text: "1", next: 1 } : undefined;
  return best;
}
