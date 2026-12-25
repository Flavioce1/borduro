/**
 * A rider who says they feel unwell gets one fixed answer, written here: no figure of the ride may reassure them, and
 * no language model may phrase it. Everything else comes after, whatever the rest of the sentence asks.
 *
 * Read in the text given by `readable` (heard.ts): lower case, no accents. Ordinary suffering ("my legs hurt", "I'm
 * cooked", "j'ai mal aux jambes") is left to the coach.
 */
import type { Language } from "./language";

const w = String.raw;
const FEEL = w`(?:i(?:'?m| am)?|i(?:'?ve| have) been|i(?:'?m| am)? (?:just |really |starting to |suddenly )*(?:feel(?:ing)?|get(?:ting)?)|feel(?:ing)?|am|still)(?: (?:a bit|a little|a lot|really|very|so|pretty|quite|kind of|kinda|sort of|suddenly|all|like i'?m|super))*`;
const GOING_TO = w`(?:gonna|going to|about to|might|could|will|i'?ll|think i(?:'?ll|'?m)?|nearly|almost|feel like|want to|need to|have to|gotta)(?: (?:be|just))?`;
const JE = w`(?:je |j'|me |m')`;

const UNWELL = new RegExp(
  w`(?<![a-z\d])(?:${[
    // English.
    w`${FEEL} (?:dizzy|faint|light-?headed|woozy|unwell|ill|sick|nauseous|nauseated|queasy|shaky|disoriented|confused)`,
    // Without a subject: "Dizzy, can I hold this?". Not a rider of that name: "Dizzy attacks, do I follow?".
    w`(?<=^|[.,;:!?] )(?:(?:a bit|a little|so|very|really|pretty) )*(?:dizzy|light-?headed|nauseous|woozy)(?=\W*$|[.,;:!?])`,
    // "Je me sens mal", said in English. "My legs feel terrible" and "I feel bad for him" are not.
    w`i(?:'?m| am)? (?:\w+ )?feel(?:ing)? (?:(?:a bit|really|very|so|pretty|quite) )*(?:terrible|awful|horrible|bad)(?! (?:for|about|leaving|letting)|(?: \w+){0,3} legs)`,
    w`(?:don'?t|do not|not|never) (?:feel|feeling) (?:\w+ )?(?:well|good|right)|something(?:'?s| is)? (?:\w+ )?wrong with my (?:heart|chest|breathing)`,
    w`${GOING_TO} (?:faint|pass out|passing out|black out|blacking out|throw(?:ing)? up|puke|puking|vomit|vomiting|sick|collapse)`,
    w`(?:i'?m|i) (?:keep )?(?:fainting|blacking out|passing out|throwing up|vomiting|seeing (?:stars|double|spots|black))`,
    w`(?:i )?(?:nearly|almost|just) (?:fainted|passed out|blacked out|threw up|collapsed)|dizziness|nausea|vertigo`,
    w`head(?:'?s| is) spinning|(?:everything|the room)(?:'?s| is) spinning|(?:my )?(?:vision|sight)(?:'?s| is)? (?:\w+ )?(?:blurr\w*|going|gone|black|dark|narrow\w*|tunnel\w*)`,
    w`(?:pains?|tight(?:ness)?|pressure|burning|ache|aching|stabbing|discomfort)(?: \w+){0,3} (?:in|on|across) (?:my |the )?(?:chest|heart|jaw|left arm|left shoulder)`,
    w`(?:chest|heart|jaw|left arm|left shoulder)(?:'?s| is| are| feels?| really| still| has been| kind of| kinda){0,3} (?:hurt(?:s|ing)?|pains?|painful|ache?s?|aching|tight(?:ness)?|burning|sore)`,
    w`(?:heart)(?:'?s| is| keeps?| feels like it'?s?)? (?:\w+ )?(?:skipping|fluttering|flutters?|palpitat\w*|irregular|pounding (?:weird|strange|funny)\w*|beating (?:weird|strange|funny|irregular)\w*)|palpitations?`,
    w`(?:can'?t|cannot|can not|hard to|struggling to|trouble|difficulty) (?:\w+ )?breath(?:e|ing)|(?:can'?t|cannot) (?:\w+ )?(?:catch|get) (?:my|any) (?:breath|air)`,
    // French, without accents.
    w`tete (?:me |qui |a |commence a )*tourn\w*|(?:ca|tout) (?:me )?tourne(?: autour(?: de moi)?)?(?=\W*$)|vertiges?|etourdi\w*|malaise`,
    w`${JE}(?:me )?(?:sens?|sentir|sentais) (?:\w+ )?(?:mal|pas bien|partir|faible|bizarre|nauseeu\w+|vaseu\w+)`,
    w`(?:tomber|tombe) dans les pommes|m'?evanoui\w*|(?:perdre|perds) connaissance|tourner de l'oeil|(?:je |j'|vais )?(?:vomi[srt]?|vomir|gerber|degueuler)|nausees?|envie de (?:vomir|gerber)`,
    w`je vois (?:trouble|flou|double|noir|des (?:etoiles|points|taches))|(?:ma )?(?:vue|vision) (?:\w+ )?(?:se |est )?(?:brouille|trouble|floue?|baisse)`,
    w`(?:mal|douleurs?|pointe|oppression|serrement|poids|brulure)(?: \w+){0,2} (?:au|a la|dans la|dans le|a l'|sur la) ?(?:poitrine|coeur|thorax|sternum|machoire|bras gauche|epaule gauche|cage thoracique)`,
    w`(?:poitrine|coeur|thorax|bras gauche)(?: qui| me| se)* (?:serre|brule|fait mal|lance|oppress\w*|a des rates|rate|saute|s'?affole|s'?emballe|palpite|bat (?:bizarre|irregul)\w*)|palpitations?`,
    w`je (?:ne )?suis (?:\w+ )?pas (?:tres |du tout )?bien(?! (?:place|parti|dose|cale|rapide))|serre(?: \w+){0,2} (?:dans )?la poitrine`,
    w`(?:peux|peut|arrive|arrives) (?:pas |plus |meme plus )+(?:a )?respirer|(?:du |j'ai du )?mal a respirer|(?:j'|je )etouffe`,
  ].join("|")})(?![a-z\d])`,
);

/** What the question says of the others, up to where it comes back to the rider. */
const OF_OTHERS =
  /(?<![a-z\d])(?:(?:is|are) (?:he|she|they)|(?:he|she|they|il|elle|ils|elles)(?:'?s|'?re| is| are| looks?| va| vont| a l'air| ont l'air| fait(?= un malaise)| font(?= un malaise)))(?![a-z\d])(?:(?!(?<![a-z\d])(?:i|my|me|je|j|mon|ma|mes)(?![a-z\d]))[^,.;:!?])*/g;

/** True when the rider says they feel unwell. `q` comes from `readable`. */
export function saysUnwell(q: string): boolean {
  return UNWELL.test(q.replace(OF_OTHERS, " "));
}

const TEXT: Record<Language, string> = {
  en: "Stop riding now and sit down. If your chest hurts, if you struggle to breathe, or if it does not pass within a few minutes, call the emergency number.",
  fr: "Arrête de pédaler et assieds-toi. Si tu as mal à la poitrine, du mal à respirer, ou si ça ne passe pas en quelques minutes, appelle les secours.",
};

export const unwellText = (language: Language): string => TEXT[language];

/** True for the answer of a rider told to stop, in any language: it is kept in the race saved for a restart. */
export const isUnwellText = (text: string): boolean => Object.values(TEXT).includes(text);
