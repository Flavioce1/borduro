/**
 * Finds the figures of a sentence, with what they measure: "320 watts", "three hundred and twenty watts", "about a
 * minute and a half", "six kilomètres et demi". Used to compare what the model wrote with the facts (see guard.ts).
 *
 * English and French are read together: a small model sometimes answers in the wrong language, and its figures must be
 * checked all the same.
 */

/** `other` is a unit the facts never use (grams, miles): such a figure cannot come from them. */
export type Unit = "W" | "W/kg" | "%" | "s" | "km" | "bpm" | "rpm" | "km/h" | "kJ" | "day" | "zone" | "other";

export interface Figure {
  /** In the unit below: durations in seconds, distances in kilometers. */
  value: number;
  /** Undefined when nothing says what the figure measures ("hold 320"). */
  unit?: Unit;
  /** Size of the last digit or part said: 0.1 for "4.2", 60 for "7 minutes", 0.001 for "500 m". */
  step: number;
  /** The number as said, before any conversion: 7 for "7 minutes". */
  said: number;
  /** Written in words. */
  words: boolean;
}

interface Token {
  text: string;
  /** No space before it. */
  glued: boolean;
}

const EN_SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const FR_SMALL = "zéro un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize".split(" ");
const SMALL = new Map<string, number>([...EN_SMALL.map((w, i) => [w, i] as const), ...FR_SMALL.map((w, i) => [w, i] as const), ["une", 1]]);
const TENS = new Map<string, number>([
  ["twenty", 20], ["thirty", 30], ["forty", 40], ["fifty", 50], ["sixty", 60], ["seventy", 70], ["eighty", 80], ["ninety", 90],
  ["vingt", 20], ["vingts", 20], ["trente", 30], ["quarante", 40], ["cinquante", 50], ["soixante", 60],
]);
/** "Une vingtaine de minutes": about twenty. */
const ABOUT = new Map<string, number>([["dozen", 12], ["dizaine", 10], ["douzaine", 12], ["quinzaine", 15], ["vingtaine", 20], ["trentaine", 30], ["quarantaine", 40], ["cinquantaine", 50], ["soixantaine", 60], ["centaine", 100]]);
const HUNDRED = /^(?:hundred|cents?)$/;
const THOUSAND = /^(?:thousand|mille)$/;
const ARTICLE = /^(?:an?|une?)$/;
const isEnglish = (word: string) => EN_SMALL.includes(word) || /ty$/.test(word);

/** Unit spellings, as token sequences separated by spaces. The longest one that matches wins. */
const UNITS: [Unit, number, string[]][] = [
  ["W/kg", 1, ["w / kg", "watt / kg", "watts / kg", "w per kg", "watt per kilo", "watts per kilo", "watts per kilogram", "watts a kilo", "watt par kilo", "watts par kilo", "watts par kilogramme", "watts le kilo", "watts au kilo"]],
  ["W", 1, ["w", "watt", "watts"]],
  ["W", 1000, ["kw", "kilowatt", "kilowatts"]],
  ["%", 1, ["%", "percent", "per cent", "pour cent", "pourcent", "pourcents", "point", "points"]],
  ["s", 1, ["s", "sec", "secs", "second", "seconds", "seconde", "secondes"]],
  ["s", 60, ["min", "mins", "mn", "minute", "minutes"]],
  ["s", 3600, ["h", "hr", "hrs", "hour", "hours", "heure", "heures"]],
  ["km/h", 1, ["km / h", "kmh", "kph", "kilometers per hour", "kilometres per hour", "kilometers an hour", "kilometres an hour", "kilomètres heure", "kilomètre heure", "kilomètres par heure", "kilomètres à l ' heure"]],
  ["km", 1, ["km", "kms", "kilometer", "kilometers", "kilometre", "kilometres", "kilomètre", "kilomètres"]],
  ["km", 0.001, ["m", "meter", "meters", "metre", "metres", "mètre", "mètres"]],
  ["bpm", 1, ["bpm", "beats", "beats per minute", "beats a minute", "beat per minute", "pulsation", "pulsations", "pulsations par minute", "pulsations minute", "battements", "battements par minute"]],
  ["rpm", 1, ["rpm", "revs", "revolutions", "revolutions per minute", "revolutions a minute", "revolution per minute", "tours par minute", "tours minute", "tours / min", "tr / min"]],
  ["kJ", 1, ["kj", "kilojoule", "kilojoules"]],
  ["day", 1, ["day", "days", "jour", "jours"]],
  ["day", 7, ["week", "weeks", "semaine", "semaines"]],
  ["other", 1, ["g", "gram", "grams", "gramme", "grammes", "ml", "milliliter", "milliliters", "millilitre", "millilitres", "cl", "centilitres", "liter", "liters", "litre", "litres", "cal", "kcal", "calories", "degree", "degrees", "degré", "degrés", "°", "mile", "miles", "mph", "kg", "kilos", "kilograms", "kilogrammes"]],
];
const SPELLINGS = UNITS.flatMap(([unit, factor, list]) => list.map((s) => ({ unit, factor, tokens: s.split(" ") }))).sort((a, b) => b.tokens.length - a.tokens.length);

/** Parts of a unit that read more simply as a number. */
const FRACTIONS: [RegExp, string][] = [
  [/\b(?:three quarters of an hour|trois[ -]quarts d'heure)/g, "45 min"],
  [/\b(?:(?:a )?quarter of an hour|(?:un )?quart d'heure)/g, "15 min"],
  [/\b(?:half an hour|(?<!and (?:a )?)(?:a )?\bhalf[ -]hour|(?:une )?demi[ -]heure)/g, "30 min"],
  [/\b(?:half a minute|(?<!and (?:a )?)(?:a )?\bhalf[ -]minute|(?:une )?demi[ -]minute)/g, "30 s"],
  [/\b(?:half a kilomet(?:er|re)|(?:un )?demi[ -]kilomètre)/g, "0.5 km"],
  [/\b(?:half a kilowatt|(?:un )?demi[ -]kilowatt)/g, "500 w"],
];

/**
 * Digits in other forms (full width, bold, circled) become plain ones, and invisible characters go: the voice reads
 * them all the same.
 */
export function plainText(text: string): string {
  return text
    .replace(/(\d)\s?½/g, "$1 and a half")
    .replace(/½/g, "0.5")
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "");
}

const NUMBER = String.raw`\d{1,3}(?:[,\u00a0\u202f ]\d{3})+(?!\d)|\d+(?:[.,]\d+)?`;

function tokenize(text: string): Token[] {
  let t = plainText(text).toLowerCase().replace(/[’′]/g, "'").replace(/(\p{L})(hundred|thousand)/gu, "$1 $2");
  for (const [pattern, value] of FRACTIONS) t = t.replace(pattern, value);
  // "1:30" is a duration; "2nd" and "3e" are ranks, not quantities, unless a power or a percentage follows.
  t = t.replace(/(?<!\d)(\d{1,2}):(\d{2})(?!\d)/g, "$1 min $2 s").replace(/\d+(?:st|nd|rd|th|ers?|ère|e|ème|eme)(?!\p{L})(?!\s*(?:%|(?:k?w|(?:kilo)?watts?|percent|pour ?cent)(?!\p{L})))/gu, " ");
  const out: Token[] = [];
  let end = 0;
  for (const m of t.matchAll(new RegExp(String.raw`${NUMBER}|\p{L}+|[^\s\p{L}\d]`, "gu"))) {
    out.push({ text: m[0], glued: m.index === end });
    end = m.index + m[0].length;
  }
  return out;
}

const isDigits = (token: Token | undefined) => token !== undefined && /^\d/.test(token.text);
const parseDigits = (n: string) => (/[,\u00a0\u202f ]\d{3}$/.test(n) ? Number(n.replace(/\D/g, "")) : Number(n.replace(",", ".")));

interface Read {
  value: number;
  /** Size of the last digit. */
  step: number;
  next: number;
  words: boolean;
  article?: boolean;
}

/** Reads one number, in digits or in words, starting at a token. */
function readNumber(tokens: Token[], start: number): Read | undefined {
  const word = (i: number) => tokens[i]?.text ?? "";
  const first = word(start);
  if (isDigits(tokens[start])) {
    const decimals = /[,\u00a0\u202f ]\d{3}$/.test(first) ? 0 : (first.split(/[.,]/)[1]?.length ?? 0);
    return withHalf({ value: parseDigits(first), step: 10 ** -decimals, next: start + 1, words: false });
  }
  const about = ABOUT.get(first) ?? (ARTICLE.test(first) ? ABOUT.get(word(start + 1)) : undefined);
  if (about !== undefined) {
    let next = start + (ABOUT.has(first) ? 1 : 2);
    if (word(next) === "de") next++;
    else if (word(next) === "d" && word(next + 1) === "'") next += 2;
    return { value: about, step: about / 5, next, words: true };
  }

  let total = 0;
  /** What is being built under a thousand; undefined before its first word. */
  let part: number | undefined;
  let i = start;
  let lastWord = "";
  let read = false;
  if (/^an?$/.test(first) && (HUNDRED.test(word(start + 1)) || THOUSAND.test(word(start + 1)))) i++;
  for (; ; ) {
    let j = i;
    if (read && word(j) === "-") j++;
    const w = word(j);
    const small = SMALL.get(w);
    const tens = TENS.get(w);
    const cur: number | undefined = part;
    // Not "two hundred and two hundred fifty", the two ends of a range.
    if (read && w === "and" && /^(?:hundred|thousand)$/.test(lastWord) && (SMALL.has(word(j + 1)) || TENS.has(word(j + 1))) && word(j + 2) !== "hundred") {
      lastWord = "and";
      i = j + 1;
      continue;
    }
    if (w === "et" && cur !== undefined && cur % 100 >= 20 && cur % 10 === 0 && /^(?:une?|onze)$/.test(word(j + 1))) {
      part = cur + (SMALL.get(word(j + 1)) ?? 0);
      lastWord = word(j + 1);
      i = j + 2;
      continue;
    }
    // "Three oh five".
    if (w === "oh" && cur !== undefined && cur > 0 && cur < 10 && total === 0 && (SMALL.get(word(j + 1)) ?? 10) < 10) {
      part = cur * 100 + (SMALL.get(word(j + 1)) ?? 0);
      i = j + 2;
      break;
    }
    if (small !== undefined) {
      const rest = (cur ?? 0) % 100;
      if (cur === undefined || (cur > 0 && rest === 0)) part = (cur ?? 0) + small;
      else if (small > 0 && small < 10 && rest >= 20 && rest % 10 === 0) part = cur + small;
      // French counts on from ten, sixty and eighty: dix-sept, soixante-douze, quatre-vingt-dix.
      else if (rest === 10 && lastWord === "dix" && small >= 7 && small < 10) part = cur + small;
      else if ((rest === 60 || rest === 80) && /^(?:soixante|vingts?)$/.test(lastWord) && small >= 10) part = cur + small;
      // "One fifteen" is how riders say 115.
      else if (cur < 10 && total === 0 && small >= 10 && isEnglish(lastWord) && isEnglish(w)) part = cur * 100 + small;
      else break;
    } else if (tens !== undefined) {
      if (cur === undefined || (cur > 0 && cur % 100 === 0)) part = (cur ?? 0) + tens;
      else if (/^vingts?$/.test(w) && lastWord === "quatre") part = cur + 76;
      // "Three twenty" is 320.
      else if (cur > 0 && cur < 10 && total === 0 && isEnglish(lastWord) && isEnglish(w)) part = cur * 100 + tens;
      else break;
    } else if (HUNDRED.test(w) && (cur === undefined || (cur > 0 && cur < 20))) part = (cur ?? 1) * 100;
    else if (THOUSAND.test(w) && total === 0) {
      total = (cur ?? 1) * 1000;
      part = undefined;
    } else break;
    lastWord = w;
    read = true;
    i = j + 1;
  }
  if (!read) return ARTICLE.test(first) ? { value: 1, step: 1, next: start + 1, words: true, article: true } : undefined;
  const value = total + (part ?? 0);
  if (/^(?:point|virgule)$/.test(word(i))) {
    const decimal = readDecimals(tokens, i + 1);
    if (decimal) return { value: Number(`${value}.${decimal.digits}`), step: 10 ** -decimal.digits.length, next: decimal.next, words: true };
  }
  return withHalf({ value, step: 1, next: i, words: true, ...(ARTICLE.test(first) && i === start + 1 && { article: true }) });

  /** "Six and a half kilometers". */
  function withHalf(r: Read): Read {
    const half = readHalf(tokens, r.next);
    return half && half.share === 0.5 ? { ...r, value: r.value + 0.5, step: 0.5, next: half.next } : r;
  }
}

/** "Point two five" and "virgule vingt-cinq" are both ".25". */
function readDecimals(tokens: Token[], start: number): { digits: string; next: number } | undefined {
  let digits = "";
  let i = start;
  // "Virgule quatre-vingt-cinq" does not start with a 4.
  const eighty = /^quatre (?:- )?vingts?$/;
  for (; i < tokens.length; i++) {
    const text = tokens[i]?.text ?? "";
    const small = SMALL.get(text);
    if (small === undefined || small > 9 || [2, 3].some((n) => eighty.test(tokens.slice(i, i + n).map((t) => t.text).join(" ")))) break;
    digits += small;
  }
  if (digits) return { digits, next: i };
  const whole = SMALL.has(tokens[start]?.text ?? "") || TENS.has(tokens[start]?.text ?? "") ? readNumber(tokens, start) : undefined;
  return whole ? { digits: String(whole.value), next: whole.next } : undefined;
}

/** "And a half", "et demie", "and a quarter", "et quart", "and three quarters": a share of the unit just said. */
function readHalf(tokens: Token[], start: number): { share: number; next: number } | undefined {
  const text = tokens.slice(start, start + 3).map((t) => t.text);
  if (text[0] === "and") {
    if (text[1] === "a" && text[2] === "half") return { share: 0.5, next: start + 3 };
    if (text[1] === "a" && text[2] === "quarter") return { share: 0.25, next: start + 3 };
    if (text[1] === "three" && text[2] === "quarters") return { share: 0.75, next: start + 3 };
  }
  if (text[0] === "et") {
    if (/^demie?$/.test(text[1] ?? "")) return { share: 0.5, next: start + 2 };
    if (text[1] === "quart") return { share: 0.25, next: start + 2 };
    if (text[1] === "trois" && text[2] === "quarts") return { share: 0.75, next: start + 3 };
  }
  return undefined;
}

function readUnit(tokens: Token[], start: number): { unit: Unit; factor: number; next: number } | undefined {
  const from = tokens[start]?.text === "-" ? start + 1 : start;
  for (const { unit, factor, tokens: spelling } of SPELLINGS) {
    let i = from;
    const found = spelling.every((part) => {
      if (tokens[i]?.text === "-" && i > from) i++;
      return tokens[i++]?.text === part;
    });
    if (found) return { unit, factor, next: i };
  }
  return undefined;
}

/** Idioms, not measures: "not one watt more", "give it a second". */
const isIdiom = (read: Read, unit: { unit: Unit; factor: number }) =>
  read.words && read.value === 1 && ((unit.unit === "W" && unit.factor === 1) || unit.unit === "day" || (unit.unit === "s" && unit.factor === 1));
/** "1 point a minute", "two watts a minute": the minute is not a duration of its own. */
const isRate = (before: Token | undefined) => /^(?:%|points?|percent|cent|watts?|w|per|par|every|chaque|pas|not)$/.test(before?.text ?? "");
const CONNECTOR = /^(?:to|or|à|ou|-|–)$/;

/** Every figure of the text, in order. */
export function figuresIn(text: string): Figure[] {
  const tokens = tokenize(text);
  const out: Figure[] = [];
  /** A figure without a unit just before a "to" or an "or": it takes the unit of the next one ("143 to 195 W"). */
  let open: { figure: Figure; at: number } | undefined;
  /** "Between 143 and 195 W": there, "and" links the two ends as well. */
  let between = false;
  /** Where the last figure with a unit ended. */
  let unitEnd = -1;
  let i = 0;
  while (i < tokens.length) {
    const word = tokens[i]?.text ?? "";
    if (/^(?:between|entre)$/.test(word)) between = true;
    const read = readNumber(tokens, i);
    if (!read) {
      i++;
      continue;
    }
    const before = tokens[i - 1];
    const linked = open !== undefined && open.at === i - 1 && (CONNECTOR.test(before?.text ?? "") || (between && /^(?:and|et)$/.test(before?.text ?? "")));
    const previous = linked ? open?.figure : undefined;
    open = undefined;
    const unit = readUnit(tokens, read.next);
    const glued = tokens[i]?.glued ?? false;
    const afterFigure = i === unitEnd;

    if (!unit) {
      i = read.next;
      if (read.article) continue;
      const figure: Figure = { value: read.value, step: read.step, said: read.value, words: read.words };
      if (/^zones?$/.test(before?.text ?? "") || (before?.text === "z" && glued)) figure.unit = "zone";
      // "Minutes 5 to 10", but not "for three minutes 320".
      else if ((/^minutes?$/.test(before?.text ?? "") && !afterFigure) || previous?.unit === "s") Object.assign(figure, { unit: "s", value: read.value * 60, step: read.step * 60 });
      out.push(figure);
      open = { figure, at: read.next };
      continue;
    }

    i = unit.next;
    if (isIdiom(read, unit) || (read.article && (isRate(before) || unit.unit === "other" || unit.unit === "%"))) continue;
    const figure: Figure = {
      value: read.value * unit.factor,
      unit: unit.unit,
      step: read.step * unit.factor,
      said: read.value,
      words: read.words,
    };
    if (previous && previous.unit === undefined) Object.assign(previous, { value: previous.said * unit.factor, unit: unit.unit, step: previous.step * unit.factor });
    const half = readHalf(tokens, i);
    if (half && read.step === 1) {
      figure.value += half.share * unit.factor;
      figure.step = (half.share === 0.5 ? 0.5 : 0.25) * unit.factor;
      i = half.next;
    }
    if (unit.unit === "s" && unit.factor > 1) i = addSmallerPart(tokens, i, figure, unit.factor);
    unitEnd = i;
    out.push(figure);
  }
  return out;
}

/** "3 min 20 s", "an hour and ten minutes", "une minute trente": one duration. Returns the next token to read. */
function addSmallerPart(tokens: Token[], start: number, figure: Figure, factor: number): number {
  const from = /^(?:and|et)$/.test(tokens[start]?.text ?? "") ? start + 1 : start;
  const read = readNumber(tokens, from);
  if (!read || read.article || read.value >= 60 || read.step !== 1) return start;
  const smaller = factor / 60;
  const unit = readUnit(tokens, read.next);
  const said = unit ? unit.unit === "s" && unit.factor === smaller : from === start && read.value >= 10;
  if (!said) return start;
  figure.value += read.value * smaller;
  figure.step = smaller;
  const next = unit ? unit.next : read.next;
  // "1 h 20 min 30 s".
  return smaller > 1 ? addSmallerPart(tokens, next, figure, smaller) : next;
}
