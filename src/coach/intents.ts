/** Decides what a question is about from the words it holds: the lists of words are in intentWords.ts. */
import {
  ATTACK, BRIDGE, GAP_AHEAD, HIM, HOLD, I_ATTACK, I_FOLLOW, I_SPENT, KEEP, LAST_RESORT, MY_GAP, NEXT_CLIMB, NO_TOPIC, NOT_FOR_RULES, OTHER, PER_KILO, RECOVER, ROAD, STATUS, THEM, WAIT_TO_ATTACK, ZONE,
  type Rule,
} from "./intentWords";
import type { Intent } from "./questions";

/**
 * The first rule that matches wins, so the order matters more than any single rule: what the rider says of themself and
 * who the question is about come first ("how long can HE hold that?" is about a rival), and the loose words used for
 * everything ("go", "left", "tenir") come last.
 */
const RULES: readonly Rule[] = [
  OTHER, ROAD, I_SPENT, WAIT_TO_ATTACK, I_FOLLOW, I_ATTACK, THEM, HIM, HOLD, BRIDGE, KEEP, RECOVER, ZONE, ATTACK, STATUS, NEXT_CLIMB, LAST_RESORT,
];
const FIRST_PERSON = /\b(?:i|we|je|j|on)\b/;

/** What a question is about, or undefined when no rule tells. `has` says which numbers the question holds. */
export function intentOf(q: string, has: { power: boolean; change: boolean; timed: boolean; zone: boolean }): Intent | undefined {
  const matches = ([, pattern]: Rule) => pattern.test(q);
  if (NOT_FOR_RULES.test(q)) return "unknown";
  if (PER_KILO.test(q)) return [THEM, HIM].find(matches)?.[0] ?? "unknown";
  if (has.power || has.change) {
    // "How long can I hold 300 W?" is a hold question; "can I hold 300 W for 20 min?" is a yes or no.
    if (!has.change && !has.timed && matches(HOLD)) return "hold";
    const other = FIRST_PERSON.test(q) ? undefined : [THEM, HIM].find(matches);
    return other?.[0] ?? "attack";
  }
  // "They look tired, do I go?" asks what its last words ask; the rest sets the scene.
  const last = q.match(/[,.;:!?] (?!(?:or|ou|yeah|hein|right|no|non)\b)([^,.;:!?]+)\W*$/)?.[1]?.trim();
  const asked = last && !NO_TOPIC.test(last) && RULES.find((rule) => rule !== LAST_RESORT && rule[1].test(last));
  const rule = asked || RULES.find(matches);
  // "The next climb, how far is it?": the pronoun is the climb, not a rider.
  if (rule === HIM && matches(ROAD)) return "ahead";
  if (rule === OTHER) return "unknown";
  if ((rule === I_ATTACK || rule === ATTACK) && GAP_AHEAD.test(q) && !MY_GAP.test(q)) return "bridge";
  return has.zone && (!rule || rule === ATTACK || rule === STATUS) ? "zone" : rule?.[0];
}
