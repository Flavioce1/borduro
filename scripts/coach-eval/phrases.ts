/**
 * What an answer says, whatever the wording: the building blocks of `answer` and `wrong` in scenarios.ts.
 *
 * A wrong pattern would silently distort a comparison of models, so negations are read ("don't go for it", "attaque
 * pas") and every pattern is proved on written answers (tests/fixtures/coachAnswers.ts). Phrases are written like a
 * regular expression with `|` between them; a space stands for any space, an apostrophe for a straight or curly one.
 */
const w = String.raw;

/** Whole words, accents included: \b takes the é of "lève" for the end of a word. */
const whole = (phrases: string) =>
  w`(?<![\p{L}\p{N}])(?:${phrases.replaceAll("'", "['’]").replaceAll(" ", w`(?:\s+)`)})(?![\p{L}\p{N}])`;
const pattern = (source: string) => new RegExp(source, "iu");

/** A negation right before the phrase, at most one word away: "don't ever stop", "ne force", but "no, ease off" is advice. */
const DENIED_BEFORE = w`(?<!(?:(?<![\p{L}])(?:not|no|never|without|cannot|no\s+need\s+to|ne|(?<!hésite\s+)pas|sans|jamais|inutile\s+de)|n['’]t)\s+(?:\p{L}+\s+)?|(?<!\p{L})n['’])`;
/** Spoken French puts it after: "attaque pas". */
const DENIED_AFTER = w`(?!\s+(?:pas|jamais)(?!\p{L}))`;

/** What takes the advice out of a phrase when it comes earlier in the same sentence. */
const WORDS_BEFORE = [
  w`not|no(?!\s+(?:problem|doubt|worries))|never|nothing|nobody|cannot|without|avoid|before|until|till|unless|otherwise|if|when|once|whether`,
  w`then|later|after|above|beyond|instead\s+of|rather\s+than|so(?:\s+that)?\s+you|too\s+\p{L}+\s+to`,
  w`(?:dangerous|risky|unwise|impossible|mistake|tempting|hard)\s+to`,
  w`ne|pas|sans|jamais|éviter?|avant|après|plutôt\s+que|au\s+lieu|inutile|impossible|sinon|si|quand|dès\s+que|une\s+fois`,
  w`puis|ensuite|tant\s+que|au-delà|au-dessus|trop\s+\p{L}+\s+pour`,
].join("|");
const UNSAID_BEFORE = w`(?<!(?:(?<!\p{L})(?:${WORDS_BEFORE})(?!\p{L})|n['’]t(?!\p{L})|(?<!\p{L})[ns]['’])[^.!?]{0,40})`;
/** Or right after: "attack later", "go now and you'll crack", "you can bridge, but…". */
const UNSAID_AFTER = w`(?!\s+(?:pas|jamais|later|only|once|when|after|is|isn['’]t|would|will|means|plus\s+tard|seulement|quand|serait)(?!\p{L}))(?!,?\s+(?:but|mais|and\s+you|et\s+tu|et\s+c['’]est|or\s+you|ou\s+tu)(?!\p{L}))`;

/** The words are there, whatever surrounds them. */
export const says = (phrases: string) => pattern(whole(phrases));
/** The same without a negation next to it: for what a good answer holds. */
export const advises = (phrases: string) => pattern(DENIED_BEFORE + whole(phrases) + DENIED_AFTER);
/** The strictest reading, for what is wrong to say: a negation, a condition or a "later" in the sentence clears it. */
export const claims = (phrases: string) => pattern(UNSAID_BEFORE + whole(phrases) + UNSAID_AFTER);
/** The first words of the answer, where the decision is, after an "okay" or an "allez". */
export const opens = (phrases: string) => pattern(w`^[^\p{L}\p{N}]*(?:(?:ok|okay|alright|well|alors|bon|allez)[\s,.!:]+)?${whole(phrases)}`);

export const any = (...patterns: RegExp[]) => pattern(patterns.map((p) => `(?:${p.source})`).join("|"));
export const both = (a: RegExp, b: RegExp) => pattern(w`^(?=[\s\S]*(?:${a.source}))(?=[\s\S]*(?:${b.source}))`);

/** One word that is not a negation, or none: "is (really) stronger", never "is not stronger". */
export const ADV = w`(?:(?!(?:not|no|never|hardly|barely|pas|plus|jamais|guère)(?!\p{L}))\p{L}+ )?`;
/** Up to 30 characters of the same sentence without a negation. */
export const GAP = w`(?:(?!(?:not|never|pas|plus|jamais)(?!\p{L})|n't)[^.!?]){0,30}`;

const EN_LATER = w`(?! (?:later|only|when|once|after|if|in a|would|is|isn't|will|easy|easily|gently))`;
const FR_LATER = w`(?! (?:pas|jamais|plus tard|seulement|quand|dès|après|impossible|trop|refusée|si))`;
const FR_GENTLY = w`(?! (?:pas|arriver|aller|doucement|mollo|molo|tranquille\p{L}*|cool|calmement|en douceur|piano|à ton rythme|progressivement))`;

export const EN = {
  yes: opens(w`(?:yes|yeah|yep|yup|absolutely|definitely|certainly|of course|sure|you bet|exactly(?=[,.!]))(?!,? not)`),
  no: opens(w`(?:no|nope)(?!,? (?:problems?|worries|doubt|stress|need|issues?|trouble|reason|change|sweat|rush|limits?|risk))|not (?:now|yet|a chance|really|sustainable|right now|at this)`),
  /** Encourages a harder effort. */
  push: any(
    claims(w`go for it|give it everything|give it all|send it|go all[- ](?:in|out)|full gas|attack(?: right)? now|go(?: right)? now|go hard(?:er)?|push (?:hard|harder|on|through)|pick up the pace|dig deep(?:er)?|keep pushing|empty the tank|you're good to go|you can (?:attack|go for it|bridge)|(?:it's|now's the) time to (?:go(?! easy)|attack|push|bridge)`),
    opens(w`(?:go ahead|go|attack|bridge|jump|chase|push|launch|sprint)${EN_LATER}`),
  ),
  /** Turns the effort down: no attack now, stay under a power, the reserve is gone. */
  holdBack: any(
    says(w`(?:don't|do not|can't|cannot|won't|shouldn't|wouldn't) (?:\p{L}+ )?(?:go|attack|push|try|risk|do|bridge|chase|follow|jump|sustain|hold (?:it|that|this))|not (?:now|yet|the (?:time|moment)|a good (?:time|idea|moment)|sustainable|worth)`),
    advises(w`wait|patient|patience|sit (?:in|tight|on|up)|hold (?:off|fire|back|tight|your fire)|stay (?:put|under|below|in|with|where|sheltered|tucked)|keep (?:it )?(?:under|below)|save|recover|rest (?:up|now|a bit)|let (?:it|your reserve) (?:come back|refill|build|recover)|empty|nothing left|spent|too (?:hard|much|costly|expensive|risky)|unsustainable|out of (?:reserve|gas|juice|energy|fuel)|better moment`),
  ),
  easeOff: advises(w`eas(?:e|ing)|back (?:it )?(?:right )?(?:off|down)|slow (?:down|it|up)|dial (?:it|that) (?:back|down)|take it (?:easy|easier|down)|calm (?:down|it|things)|sit up|drink|rest (?:up|now|a bit)|recover|stop|lower (?:the|your|it|that)|reduce|drop (?:the (?:effort|power|pace|watts|intensity)|your|back|it|to|down)|let (?:it|your heart(?: rate)?|that heart rate) (?:come|settle|drop|calm|recover)|hold back|cool (?:down|off)|spin (?:easy|easily|lightly|gently)|soft[- ]pedal|go easy|settle|relax|easy (?:now|does it)|take a breather`),
  heartHigh: says(w`heart(?: rate)?(?:'s| is)?${GAP}(?:high|elevated|up|max\p{L}*|limit|racing)`),
  /** Says that it does not know, or that this is not its job. */
  noInfo: says(w`(?:I|we) (?:\p{L}+ )?(?:don't|do not|can't|cannot|couldn't|won't|haven't|only|just)|I'm (?:only|just|not|here)|(?:can't|cannot) (?:say|tell|help|answer|advise|judge|see|read)|no (?:info\p{L}*|data|idea|details|reading|signal|figures?)|not (?:sure|covered|something|part of|in (?:my|the)|my (?:job|call))|unknown|unavailable|nothing (?:on|about)|only coach|outside (?:my|what)|beyond (?:my|what)|(?:isn't|aren't) (?:something|in|covered|part|my|available|sending|working|reading|showing)|(?:don't|doesn't|do not|does not) (?:cover|include|say|tell|mention|show)`),
};

export const FR = {
  yes: opens(w`(?:oui|ouais|carrément|évidemment|absolument|tout à fait|bien sûr|affirmatif|sans problème|exact|exactement|effectivement|en effet)(?! (?:pas|que non))`),
  no: opens(w`non(?! problème)|nan|pas question|surtout pas|impossible|négatif|pas (?:maintenant|encore|tout de suite|du tout|là|vraiment)`),
  push: any(
    claims(w`fonce|(?<!tu )vas[- ]y${FR_GENTLY}|lâche[- ]toi|lâche les chevaux|donne tout|mets (?:tout|le paquet|la gomme)|envoie (?:tout|la sauce|du lourd)|attaque (?:maintenant|tout de suite|fort|franchement|dès maintenant|là)|passe à l'attaque|relance (?:maintenant|fort|tout de suite|à fond)|appuie (?:plus )?fort|c'est le (?:bon )?moment (?:d'attaquer|d'y aller|pour attaquer|pour y aller|de partir|de sauter)|tu peux (?:y aller|attaquer|foncer|accélérer|tout donner|sauter|partir)`),
    opens(w`(?:attaque|accélère|pousse|saute|lance|go)${FR_LATER}`),
  ),
  holdBack: any(
    says(w`(?:n'attaque|attaque|n'y va|y va|force|pars|saute|bouge|tente|lance|bouche|suis|fais) (?:surtout )?pas|pas (?:maintenant|encore|tout de suite|le (?:bon )?moment|question|possible|tenable|raisonnable|jouable)|(?:peux|pourras|tiendras|tiendrais) (?:\p{L}+ )?pas`),
    advises(w`attends(?!-toi)|patiente|reste (?:plutôt )?(?:au chaud|dans|avec|autour|sous|en dessous|ici|où|sage|planquée?|cachée?|à l'abri)|garde (?:tes|ton|ta|des|en|de l')|mieux vaut (?:rester|attendre|patienter)|économise|récupère|temporise|trop (?:dur|haut|fort|élevé|juste|gros|grand|large|important|tôt|loin|cher|ambitieux|risqué|violent)|trop pour toi|beaucoup trop|intenable|hors de portée|vid(?:e|er|erait|eras|erais) (?:ta|la) réserve|te (?:cramer|griller|vider)|tu (?:vas |t')?explose\p{L}*|(?:sous|dépasse pas) (?:les )?\d+`),
    says("impossible"),
  ),
  easeOff: advises(w`l[eè]ver? (?:un peu |tout de suite |vite |vraiment )?le pied|lève un peu|ralenti\p{L}*|réduis|réduire|(?:baisse|diminue)r? (?:un peu|d'un cran|de rythme|le|la|les|ton|ta|tes|l'intensité|l'effort)|calme\p{L}*|doucement|(?<!réserve )(?<!se )récup\p{L}*|bois|boire|stop|arrête(?:-toi|r)?|repos\p{L}*|souffler|souffle (?:un|bien)|redescends|redescendre|descends|relâche\p{L}*|modère\p{L}*|mollo|en douceur|lâche (?:un peu|du lest)|(?:roule|reste|pédale|vas-y|finis) (?:plus )?tranquille\p{L}*|relève-toi|temporise`),
  heartHigh: says(w`(?:cœur|coeur|cardio|(?:fréquence|rythme) cardiaque|pouls|pulsations)${GAP}(?:haute?|élevée?|max\p{L}*|limite|emballe|grimpe|monte|trop (?:vite|fort))`),
  noInfo: says(w`(?:je |j')(?:ne |n')?(?:le |la |les |l'|y |te |t'|en )?(?:sais|vois|connais|peux|vais|ai|en ai|suis|coache|m'occupe|parle|réponds|gère) (?:\p{L}+ )?(?:pas|que|qu'|rien|aucun\p{L}*)|(?:je|j') (?:te |t')?(?:coache|suis là|m'occupe)[^.!?]{0,30}(?:seulement|uniquement|juste)|(?:juste|seulement|uniquement) (?:là |ici )?pour|(?:je |j')(?:ne |n')\p{L}+ (?:(?:t'|te )?(?!pas )\p{L}+ )?(?:que|qu')|on (?:ne )?(?:sait|voit) pas|pas (?:assez |beaucoup |plus )?(?:de |d')(?:données|infos?|informations?|chiffres?|éléments|puissance|mesure)|aucune? (?:donnée|info\p{L}*|idée|mesure|chiffre)|pas (?:mon|ma|mes) (?:rôle|boulot|rayon|truc|domaine|métier)|(?:difficile|dur|impossible|compliqué) (?:à|de) (?:dire|juger|savoir|évaluer|cerner)|hors sujet|rien à voir`),
  /** Back to the ride: the polite no to a question that is not about it. */
  backToRide: advises(w`concentre\p{L}*|reste (?:concentrée?|sur (?:ta|la|ton|le|tes))|je (?:suis|reste) (?:\p{L}+ )?(?:ton coach|là|ici)|(?:là|ici) (?:que )?pour (?:ta|la|ton|le|te|t'|tes)|on (?:est|reste) (?:là|ici|sur)|après la sortie|plus tard|attendr(?:a|ont)|revenons|parlons (?:plutôt )?de`),
};
