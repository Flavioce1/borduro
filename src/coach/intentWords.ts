/**
 * The words that say what a question is about, in French and English. intents.ts puts them in order.
 *
 * They are read in the text given by `readableQuestion` (heard.ts): lower case, no accents, numbers in digits, and the usual
 * mistakes of speech recognition already repaired. A question that matches nothing goes to the language model, which
 * is safer than a sure answer to another question: when in doubt, leave a phrase out. Measure any change with
 * `npx tsx scripts/question-eval/run.ts`.
 */
import type { Intent } from "./questions";

const w = String.raw;
/**
 * A list of phrases as one group. Lines are alternatives, like the `|` inside them; a line that ends with `|` goes on
 * with the next one, and `#` starts a comment.
 */
const oneOf = (phrases: string) => {
  const lines = phrases.split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
  return `(?:${lines.join("|").replaceAll("||", "|")})`;
};
/** The same as an expression that matches whole words only. */
const words = (phrases: string) => new RegExp(w`(?<![a-z\d])${oneOf(phrases)}(?![a-z\d])`);

/** What the road does. */
const CLIMB = oneOf(w`climbs?|climbing|hills?|descents?|downhills?|uphill|kickers?|ramps?|bumps?|slope|summit|top|kom`);
const BOSSE = oneOf(w`
  bosses?|climbs?|grimpees?|montees?|cotes?|descentes?|pentes?|cols?|murs?|raidards?|grimpettes?|ascension|sommet|
    difficultes?
`);

/** The rider asks for themself. */
const CAN_I = oneOf(w`(?:can|could|will|would|should|shall|may|do|must|did) (?:i|we)`);
const JE_PEUX = oneOf(w`
  (?:je|j|on) (?:peux|peut|pourrais|vais|va|dois|doit|devrais|saurais)|(?:peux|puis|dois|vais)[- ]je|faut(?:-il| que je)?|
    peux|dois
`);

/** The effort of the moment. */
const THIS = oneOf(w`this|that|it|the pace|the power|the effort|like this|here`);
const COMME_CA = oneOf(w`
  ca|comme ca|cela|(?:a )?(?:ce|cette|cet|mon|le meme|la meme|le|l') ?(?:rythme|allure|puissance|effort|intensite|tempo|
    vitesse)
`);

/** Asks for a time: how long an effort can last, or what is left of the race. */
const HOW_MUCH_TIME = oneOf(w`how (?:much )?long(?:er)?|how much time|how many (?:more )?(?:minutes?|mins?)`);
const COMBIEN_DE_TEMPS = oneOf(w`(?<!(?:tiens|tenir|tient|garde|garder|durer|rouler) )combien de (?:temps|minutes?)(?: (?:il|me|nous|faut|reste))*`);

const A_TIME = w`\d+(?:[.,]\d+)? ?(?:min(?:ute)?s?|mn|sec(?:onde?)?s?|s)`;
const FROM_NOW = w`(?:${A_TIME}|\d+(?:[.,]\d+)? ?(?:k|km|kilomet(?:er|re)s?|bornes?|miles?|m|met(?:er|re)s?))`;

/** The state of a rider. */
const TIRED = oneOf(w`
  cooked|cactus|worn out|running out|exhausted|smashed|broken|on (?:my|his|her|their) knees|toast|gassed|tired|dead|done|dying|
    fried|spent|finished|knackered|wrecked|shot|empty|fading|hurting|suffering|struggling|cracking|fresh(?:er)?|strong(?:er)?|
    weak(?:er)?|fit(?:ter)?|(?:in|into) the red|on the limit|(?:about to|gonna|going to) (?:crack|pop|blow|die)
`);
const FATIGUE = oneOf(w`
  cuite?s?|videe?s?|a bout|au bout du rouleau|hors service|brulee?s?|carbonisee?s?|creve[es]*|kapout|mal en point|grillee?s?|explosee?s?|lessivee?s?|cramee?s?|morte?s?|
    fatiguee?s?|rince(?:e|s|es)?|fraiche?s?|frais|forte?s?|costaude?s?|a bloc|a fond|dans le (?:rouge|dur)|a la limite|
    naze?s?|epuisee?s?|entame(?:e|s|es)?|facile
`);

/** A rider without a name. */
const GUY = oneOf(w`guy|person|rider|bloke|dude|fella|lad|man|woman|girl|one|wheel|leader`);
const MEC = oneOf(w`mec|gars|type|coureur|coureuse|cycliste|gus|bonhomme|celui|celle|leader|premier`);

export type Rule = readonly [Intent, RegExp];

/**
 * Not for the rules, whatever else the question says. They only know the race of the moment: a past effort, a
 * record, tomorrow or what a word means go to the language model ("how long did I hold 300 W last time?").
 */
export const NOT_FOR_RULES = words(w`
  what did i average|how long(?:'?s| is) (?:the|my) rest
  (?:tomorrow|yesterday|tonight|(?:last|next) (?:time|week|month|year|race|ride|session|workout)|mondays?|tuesdays?|
    wednesdays?|thursdays?|fridays?|saturdays?|sundays?)
  (?:how many )?(?:days|weeks|months)|what time (?:is|does|do|are)|(?:what|how) was
  (?:au|sur le|dans le|a la|pendant (?:le|la)) (?:dernier|derniere|precedent|precedente) (?:sprint|effort|montee|bosse|bloc|
    attaque|cote)
  how (?:long|many|much|far|hard|fast)(?: \w+){0,2} did i|(?:where|when|why) did (?:i|we|they|he|she)|earlier
  (?:p\.?b|p\.?r|personal best|best time|record)
  (?:demain|hier|ce soir|(?:la |les )?(?:derniere|prochaine)s? (?:fois|sortie|course|seance|semaine)|(?:la )?semaine|lundi|
    mardi|mercredi|jeudi|vendredi|samedi|dimanche|vacances)
  (?:combien de |quelques |\d+ )(?:jours?|semaines?|mois)|(?:a )?quelle heure
  (?:j'ai|on a) (?:mis|fait|tenu|roule|pousse) combien|combien (?:de \w+ )?j'(?:ai|avais) (?:mis|fait|tenu|roule|pousse)
  j'(?:avais|etais)|c'etait|(?:mon |le )?(?:record|meilleur temps)|tout a l'heure
  depuis (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|l'an|
    le debut (?:de l'annee|de la saison))
  # What a word means, and the coach itself.
  what (?:does|do) \w+(?: \w+){0,3} mean|what is (?:a |an |the )?(?:threshold|ftp|cp|vo2|endurance|tempo|w'|zone)
  difference between|how (?:do|does)(?: \w+){1,3} work|how are you|who are you
  from \d+(?:[.,]\d+)? to \d+(?:[.,]\d+)? w(?:atts)?
  (?:ca )?(?:veut|voudrait) dire|(?:la )?difference entre|c'est quoi (?:un|une|le seuil|la zone|l'endurance|le tempo|la pma)
  et toi|t'es qui|qui es[- ]tu|de \d+(?:[.,]\d+)? a \d+(?:[.,]\d+)? w(?:atts)?
`);

/** Subjects no rule answers, before a rule takes them for something else. */
export const OTHER: Rule = ["unknown", words(w`
  # Food and the body.
  (?:drink|eat|gels?|food|water|bottles?|snack|carbs|sugar|salt|caffeine|coffee|beers?|hungry|thirsty|toilet|loo|pee|
    cramps?|numb|stretch\w*|sleep|weight)
  (?:bois|boire|manger?|gels?|bidons?|barres?|sucres?|sel|ravito\w*|ravitail\w*|faim|soif|cafe|bieres?|pates|crampes?|
    toilettes|pipi|etir\w*|dormir|poids)
  # The bike, the room, the screen.
  (?:weather|rain|music|tunes?|songs?|fan|saddle|handlebars?|the (?:hoods|drops)|shoes?|cleats?|tyres?|tires|bikes?|
    wheels are|laptop|phone|screen|display|volume|calibrat\w*|recalibrat\w*|trainer difficulty|power-?ups?|sign up|settings?)
  (?:meteo|pluie|pleut|musique|chansons?|braquet|pignon|ventilo|ventilateur|(?:ma |la )selle|guidon|danseuse|chaussures?|
    cales|pneus?|roues (?:legeres|carbone|profilees)|velo|telephone|ordi\w*|ecran|(?:le |du )son|volume|(?:re)?calibr\w*|
    home[- ]?trainer|pause|regl\w*|inscri\w*|robots?|bots?|bonus)
  # Everyday requests to a voice assistant, and why the bike is slow: no rule knows.
  (?:recipes?|pancakes?|jokes?|capital of|timer|alarm|the lights|the news|spell|translate)
  (?:recettes?|crepes?|blagues?|capitale|minuteur|alarme|la lumiere|les infos|traduis|appelle)
  why (?:am i|are we|i'm) (?:so |this |that )?slow|pourquoi (?:je suis|je roule|on est|on roule) (?:si |aussi )?lent\w*|pourquoi j'avance pas
  # How many are left of a set: the coach does not know the session.
  (?:left|long|many|much) (?:\w+ )?(?:in|of) (?:this|the|my) (?:interval|set|rep|block)s?
  (?:intervals|reps|sets|efforts) (?:are |do i have )?(?:left|to go)|(?:the |my )?rest (?:after|before|between|period)
  (?:temps|minutes) de (?:recup\w*|repos|pause)
  (?:combien|reste|encore|entre)(?: \w+){0,3} (?:blocs|series|repet\w*|intervalles?|fractions)
  # Readings of the moment and places in the race.
  (?:what|which) (?:gear|time|place|position|lap)|quel(?:le)?s? (?:heure|place|position|braquet|vitesse|tour|cadence)
  combien\s?tiemes?|classement
  what(?:'?s| is| are) (?:my|the) (?:current |average |max )?heart rate
  what(?:'?s| is| are) (?:my|the) (?:current |average )?(?:hr|speed|cadence|power|watts|ftp|weight|time|score|distance|
    temperature)(?! (?:to|for))
  (?:c'est quoi|quelle est|c'est combien|combien) (?:ma|mon|la|le) (?:frequence\w*|cardio|fc|vitesse|cadence|puissance|
    poids|ftp|moyenne|temps|distance|temperature)
  how fast (?:am|are) (?:i|we)
  how (?:far|many (?:miles|k|km|kilomet(?:er|re)s?|laps))(?! (?:is |to |till |until )?(?:the |this |
    that )?${CLIMB})(?: \w+){0,3}(?: (?:go|left|done|finish|end|line|ridden|gone|did|in|remaining|rest))?
  # The time left in the race, or to recover: not how long an effort can last.
  ${HOW_MUCH_TIME}(?: (?:is it|is there|left|to go|still|now|more|(?:do )?(?:i|we) have))* (?:to|until|till|before|from) (?:the |
    we )?(?:finish|line|end(?! of (?:the|this|that|my) (?!race|ride)))
  ${HOW_MUCH_TIME}(?: is| are)? (?:left|remaining|to go)(?=\W*$| in (?:the|this) (?:race|ride))
  ${COMBIEN_DE_TEMPS} (?:avant|jusqu'a|d'ici) (?:l'|la |le )?(?:arrivee|ligne|fin|bout)(?! (?:de |du )(?:la |cette |ce |l')?${BOSSE})
  (?:(?<!(?:me|en) )reste (?:encore )?combien de (?:temps|minutes?)|combien de (?:temps|minutes?)(?: il)? reste(?:-t-il)?)(?=\W*$)
  ${HOW_MUCH_TIME}(?: (?:do|will|would) (?:i|it) (?:need|take)(?: me)?)? (?:to|until|till|before)(?: \w+){0,4} (?:recover\w*|recharged?|refill\w*|full|fresh)
  ${COMBIEN_DE_TEMPS} (?:pour|avant)(?: \w+){0,3} (?:recuper\w*|recharg\w*|rempli\w*)
  # Resting before something is for later: the reserve of the moment does not tell, nor the watts of an attack.
  (?:recover|rest|recuperer?|reposer?|souffler?)(?: \w+)? (?:before|avant)
  how long have i been|how many watts am i|what (?:power|watts?) am i
  (?:ca fait|depuis) combien de temps (?:que |qu')?(?:je|on) \w+|(?:je|on) (?:roule|pedale) depuis combien
  (?:cardio|coeur|pouls|fc) (?:est |bat )?a combien
  (?<!(?:elle|il|ca) (?:fait|dure|monte) )combien de (?:km|kilometres?|bornes|tours|metres)(?! (?:de )?(?:${BOSSE}))
  (?:je|on) (?:roule|suis|tourne|pedale) a combien|combien de watts (?:je|j'|on) (?:fais|suis|developpe|sors|pousse|envoie)
  (?:what'?s|what is) the (?:gap|time gap)|(?:c'est quoi|quel est) l'ecart
  how(?:'?s| is) my (?:cadence|speed|power|watts|heart ?rate|hr|pulse)
  comment (?:est |va )?(?:ma|mon) (?:cadence|vitesse|puissance|cardio)|(?:ma|mon) (?:cadence|vitesse|puissance|cardio)(?: est| elle est| il est)? comment
  comment (?:est |va )?(?:la )?(?:cadence|vitesse)|elle est comment ma (?:cadence|vitesse|puissance)
  (?:pedal\w*|spinning) too (?:slow\w*|fast|quick\w*)|(?:mouline|pedale|tourne les jambes) (?:trop|pas assez) (?:vite|lentement)
  # An attack for later: the coach only judges the one made now.
  (?:${CAN_I} (?:\w+ )?|^)(?:attack|go|push|sprint|jump|launch|kick)(?: (?!now|or|for|at)\w+)? in ${FROM_NOW}(?! or now)
  (?:${JE_PEUX} (?:\w+ )?(?:attaquer|partir|sprinter|accelerer|y aller|lancer)|(?:j'|on |^)attaque|(?:j'|on )y va(?:is)?|je (?:pars|sprinte|lance)|j'accelere)(?: (?!maintenant|ou|pendant|a)\w+)? dans ${FROM_NOW}(?! ou maintenant)
`)];

/** A named climb, or what comes next on the road. */
export const ROAD: Rule = ["ahead", words(w`
  (?:much )?(?:further|higher|longer) (?:up|to the top)|(?:are we|we) going (?:down|up|downhill|uphill)|how (?:far|long) does \w+ \w+ (?:go on|last)
  after (?:this|that|the) ${CLIMB}(?: \w+){0,3} another|(?:arrive|bientot|encore loin)(?: \w+)? en haut|encore (?:une?|des) ${BOSSE}|apres (?:la|cette|ce|le) ${BOSSE}|(?<=^|^et )ca (?:descend|monte)(?: enfin| toujours)?(?=\W*$)
  ^(?:and )?(?:the )?(?:next )?(?:climb|hill|summit|top|descent|finish)(?: (?:soon|next|now|when|long|steep|ahead|
    far))?(?=\W*$)
  ^(?:et )?(?:la |le |l')?(?:prochaine? )?${BOSSE}(?: (?:bientot|quand|apres|long(?:ue)?|raide|loin))?(?=\W*$)
  (?:next|rest) (?:part|bit|section|stretch|kilomet(?:er|re)s?|km|mile) (?:of )?(?:the )?(?:course|road|route|race|stage)?
  (?:is that|was that|are we) (?:it|done|all|the end|the last)(?: \w+){0,2} ${CLIMB}|how long does (?:it|this|that) go on
  (?:is it|does it)(?: \w+){0,2} (?:hill|climb|uphill|downhill|flat)(?: after| next| from here)
  (?:on a|j'ai|nous avons|il y a|reste)(?: \w+){0,3} ${BOSSE}(?: (?:apres|encore|ensuite|bientot|a venir))?(?=\W*$)
  (?:elle|il|ca) (?:fait|dure|monte) (?:a )?combien(?: de \w+)?,? (?:la|cette|le|ce) ${BOSSE}
  ${BOSSE} (?:est|c'est) (?:\w+ )?(?:loin|long(?:ue)?|raide|dure?|finie?|terminee?)
  (?:raide|long(?:ue)?|dure?|loin),? (?:la|cette|le|ce) (?:\w+ )?${BOSSE}
  (?:how long|how far|when|where)(?: \w+){0,3} (?:top out|tops out|level(?:s)? (?:off|out)|flatten(?:s)?(?: out)?|
    ease(?:s)?(?: off)?|stop(?:s)? (?:going up|climbing)|crest|go(?:es)? (?:up|down))
  (?:prochaine?|derniere?|cette|ce|la|le) ${BOSSE},? (?:il|elle) est (?:dans|a|encore|loin|long(?:ue)?|raide)
  (?:next|last|final|this|that|the) (?:${CLIMB}|wall|bump)(?: \w+)?,? (?:is it|how|when|where)(?: \w+){0,2} (?:long|steep|
    hard|bad|far|big|much|end|stop|top)
  (?:anything|something|what) (?:\w+ )?(?:coming|ahead|up the road|waiting)
  (?:does|will) it (?:go|kick|climb|ramp|drop|flatten|ease|get) (?:up|down|\w+er|off|out)
  (?:du |de |le |beaucoup de )?(?:denivele|d\\+)|(?:on|ca|elle|il) (?:bascule|culmine)\w*
  ${BOSSE},? (?:il |elle |c'est |ca )(?:\w+ ){0,3}(?:combien|quand|ou|long(?:ue)?|raide|loin|dure?)
  (?:longueur|pourcentage|pente|profil|distance),? (?:de |du |d')?(?:la |le |l'|cette |ce )?(?:\w+ )?${BOSSE}
  (?:elle|ca|il) (?:s'arrete|finit|se termine|s'arretera) (?:quand|ou|bientot|dans combien)
  (?:apres|derriere) (?:le |la |l'|cette |ce )?(?:\w+ )(?:ca donne|c'est|il y a|y a) quoi
  how (?:long|steep|hard|big|high|bad|far|much (?:longer|more|further))(?:'?s| is| to| till| until| of)?(?: (?!can|could|
    should|do|am|i)[a-z]+){0,3} ${CLIMB}
  (?:what|whats)(?:'?s| is)? (?:ahead|up ahead|coming|next|up next|after|round|around|over|up the road)
  what comes (?:next|after)|road (?:like )?ahead
  (?:does|will|is|when does|when is) (?:it|this|the (?:road|climb|hill|finish))(?: (?:get|go|ever|really|still|all|a|
    bit))* (?:flat(?:ten)?s?(?: out)?|steep(?:er)?|easier|harder|up|down|kick up|climb(?:ing)?|uphill|downhill|over|end|
    ease(?: off)?|level(?: off)?|top out|hilly)
  (?:course|road|route|stage|climb|gradient) profile|profile ahead|course ahead
  what(?:'?s| is) the (?:profile|gradient|grade|route|terrain|rest of|course|road|finish like|run-?in)
  is there (?:a|an|another|any) (?:\w+ )?${CLIMB}
  (?:qu'est-ce qui|qu'est ce qui|ce qui) (?:arrive|vient|m'attend|nous attend)
  (?:qu'est-ce qu'il y a|qu'y a-t-il|(?:il )?y a quoi|c'est quoi|quoi) (?:devant|apres|ensuite|la suite|le profil|
    le parcours|derriere (?:la|cette|le))
  suite du parcours|profil (?:du|de la|de l'|apres|ensuite)
  (?:il )?y (?:en )?a(?:-t-il)? (?:encore |bientot )?(?:une?|des|d'autres|combien de|du) (?:\w+ )?(?:${BOSSE}|plat)
  combien de (?:de )?${BOSSE}
  ca (?:monte|grimpe|descend|redescend|remonte)(?: (?:encore|quand|longtemps|bientot|apres|jusqu\w*|ensuite|fort|beaucoup))+
  ca (?:se calme|s'aplatit|redescend) (?:quand|apres|bientot)
  c'est (?:encore )?(?:plat|du plat|vallonne|long|raide|loin|quand le sommet)(?: (?:apres|ensuite|encore|jusqu\w*|la|cette|
    le))*
  (?:la|le|cette|ce|une|prochaine?) ${BOSSE} (?:est |fait |dure |finit |se termine |elle |c'est |
    est-elle )(?:\w+ )?(?:long(?:ue)?|raide|loin|dure?|combien|quand|comment|longtemps|bientot|encore)
  (?:long(?:ue)?|raide|loin|dure?) (?:encore )?(?:la|cette|le|ce) (?:\w+ )?${BOSSE}
  ${BOSSE}.{0,30}reste combien
  (?:il )?(?:en )?reste combien (?:de ${BOSSE}|de (?:ca|cette)|jusqu'en haut|avant le sommet|
    avant (?:la )?fin de la ${BOSSE}|pour (?:finir|passer) (?:la|cette))
  combien (?:de \w+ )?(?:jusqu'(?:en haut|au sommet)|avant (?:le sommet|la bascule))
  (?:quand|ou) (?:est )?(?:le |la )?(?:sommet|bascule)|(?:le )?sommet (?:est |c'est )?(?:loin|encore|dans|quand|a combien)
`)];
/** Attacking now or later on the road: only "wait for them" is about the others. */
export const WAIT_TO_ATTACK: Rule = ["attack", words(w`
  wait(?:ing)? for (?:the |this |that )?(?:last |final |next )?(?:sprint|finish|end|k|km|kilomet(?:er|re)s?|mile|${CLIMB})
  attend(?:s|re)? (?:le |la |l'|les |cette |ce )?(?:derniere?s? |prochaine? )?(?:sprint|arrivee|fin|km|kilometres?|borne|${BOSSE})
`)];

/** Not riders: "the top is 2 minutes away" gives no gap to close. */
const PLACE = oneOf(w`${CLIMB}|${BOSSE}|finish|line|end|sprint|it|this|that|arrivee|ligne|fin`);
const FROM_PLACE = w` (?:from |de |du |d')?(?:the |this |l'|la |le |cette )?${PLACE}\b`;
/** A gap in seconds between riders: "8 seconds, do I go?" is about closing it, not about an effort of 8 s. */
export const GAP = words(w`
  (?:gap|ecart) (?:of |is |est |de |est de |a )*${A_TIME}
  ${A_TIME} (?:gap|ahead|in front|up the road|behind|on (?:me|us|them|him|her|the (?:group|bunch|pack|field)))
  ${A_TIME} (?:d'ecart|de trou|devant|derriere|d'avance|de retard|sur (?:moi|nous|eux|lui|le (?:groupe|peloton))|a (?:combler|boucher|reprendre))
  (?!${PLACE}\b)[a-z]+(?:'?re|'s|'?m| is| are| am) (?:at ${A_TIME}|${A_TIME} (?:up|down|back|off|away|clear))(?!${FROM_PLACE})
  (?:(?:they|guys|riders|leaders)(?:'ve| have)|(?!${PLACE}\b)[a-z]+(?:'s(?= got)| has))(?: got)? ${A_TIME}
  (?:(?:ils|elles) ont|(?:il|elle|groupe|peloton|echappee|devant) a)(?: pris)? ${A_TIME}
  (?!${PLACE}\b)[a-z]+ (?:est|sont|suis) a ${A_TIME}(?!${FROM_PLACE})
`);
/** The rider holds the gap, or it is behind them. */
export const MY_GAP = words(w`
  i(?:'?ve)?(?: have| got)|we(?:'?ve)?(?: have| got)|(?:j'ai|on a)(?! ${A_TIME} (?:de retard|a (?:combler|boucher|reprendre)))
  (?:i'?m|we'?re|i am|we are|je suis|on est)(?: a)? ${A_TIME} (?:ahead|up|clear|devant)|on (?:them|him|her)|sur (?:eux|lui)
  (?<!(?:ils|elles) ont .*|(?:il|elle|groupe|peloton|echappee|devant) a .*)d'avance
  (?<!(?:i'?m|we'?re|i am|we are|je suis|on est) .*)(?:behind|derriere|${A_TIME} (?:back|down))
`);

/** Going with the others or not, in the first person: it wins over what the question says they do ("they're off, do I follow?"). */
export const I_FOLLOW: Rule = ["bridge", words(w`
  (?:group|bunch|guys|riders|break) (?:\w+ ){0,3}(?:can i|do i) (?:reach|catch|get to|make)|(?:get|jump|go) over to (?:them|the)|(?:sit|stay|ride) behind (?:these|those|them|this|the)|in (?:that|the) break,? do i
  (?:je )?(?:fais|faire) le (?:saut|bond|trou)|(?:retourne|retourner|remonte|remonter) (?:dans|sur|avec) (?:le |la |les )?(?:groupe|peloton|paquet|roues)
  ^(?:and |so |do i )?(?:follow|chase|bridge|wait|stay|sit in|close it)(?=\W*$)|go after (?:them|him|her|it|that)
  (?:riding|getting|going|pulling|slipping) away
  ^(?:et )?(?:je )?(?:suivre|rejoindre|rouler dessus|attendre)(?=\W*$)|(?:je |j')attends (?:les|le|la|un|ici)(?: \w+)?
  (?:rester|reste) (?:\w+ ){0,3}(?:dans|avec|au|derriere) (?:le |la |les |ce |cette |mon )?(?:groupe|pack|paquet|peloton|
    roues?|frais|chaud|wagon|autres|eux)
  (?:ils|elles|ca) (?:s'eloigne|s'en vont|se barre|part|file)\w*
  (?:do|should|can|could|must|shall) i (?:just |even |try to |really )*(?:follow|join|chase|bridge|close|react|respond|
    cover|go with|go across|get across|get back|come back|let (?:them|him|her|it|the)|hide|draft|sit in|sit on|sit behind|
    wait)
  (?:get|come|fight|claw|make it|make my way) back (?:on|in|to the|into)
  (?:hang on|hold|stick) (?:or|to) (?:let|the wheel|the group|them)|let go of the wheel
  no man'?s land|(?:been|got|get|getting|i'?m) dropped|in the (?:draft|wheels?|slipstream)|catchable
  on my own|by myself|between (?:two )?(?:the )?groups|seconds? (?:down|back|behind)
  je (?:les|le|la) (?:suis|chasse|rejoins|reprends|laisse)
  (?:faut|je (?:dois|devrais|peux|vais)|on (?:doit|peut)|dois-je)(?: que je| qu'on)?(?: les?| la)? (?:suivre|suive)(?=\W*$)
  on (?:les? |la )?suit(?=\W*$)|(?:y (?:vais|va|aller)|je (?:vais|pars)|on part|partir) avec (?:eux|elles?|lui)
  (?<!(?:comment|ou|que) )je (?:suis|chasse|rentre|recolle|reviens|me releve|temporise|m'accroche)(?=\W*$| ou\b)
  (?:je m'|m'|s')accroch\w*
  (?:je |j')?(?:laisse|laisser|lache|abandonne) (?:le |la |les |leurs? |cette |ce )(?:wagon|groupe|roues?|paquet|peloton|
    partir|filer|echappee)
  je me laisse (?:glisser|decrocher|reprendre)|(?:tout )?seule? (?:entre|devant|derriere)|entre (?:les |2 |deux )?groupes
  (?:fait|suis|etre|etais) (?:decroch|largu|lach|distanc)\w*|(?:dans |a )(?:l'aspi\w*|l'abri|les roues)
  revenir (?:dedans|dessus|devant|dans)|secondes? (?:a (?:combler|boucher|reprendre)|de retard|devant)|planqu\w*
`)];
/** The next climb named in passing: "next climb?", but not "do I attack on the next climb?". */
export const NEXT_CLIMB: Rule = ["ahead", words(w`
  (?:next|last|final|any|any more|more|another|many) (?:\w+ )?(?:${CLIMB}|wall)
  (?:prochaine?s?|derniere?s?) (?:\w+ )?${BOSSE}|to the (?:top|summit)
`)];

/** Whether to rest: the reserve says it, not the zone of the moment. Resting before something is for later. */
export const RECOVER: Rule = ["status", words(w`
  (?:${CAN_I}|do i need to|(?:is it )?time to|need to) (?:\w+ )?(?:recover|rest|take a (?:break|breather|rest))(?=\W*$| (?:now|yet|here|a (?:bit|little)|for a (?:bit|while)))
  (?:${JE_PEUX}|(?:j'ai )?besoin de|(?:c'est )?le moment de) (?:me |m')?(?:un peu )?(?:recuperer|recup|reposer|souffler)(?=\W*$| (?:maintenant|la|ici|un peu|encore))
  je (?:me repose|recupere|souffle)(?=\W*$| (?:maintenant|la|ici|un peu))
`)];

/** Someone else: one rider, or several. */
export const HIM: Rule = ["rival", words(w`
  (?:far off|close to|near) (?:cracking|blowing|popping)(?: \w+)? is (?:he|she|it)|le (?:numero )?(?:\d+|dossard)(?: \w+)? est|(?:il|elle) me (?:colle|suit|marque|lache)|(?:is|will|can) (?!it\b|this\b|that\b|there\b|the\b|my\b|i\b)[a-z]+ (?:going to |gonna )?(?:hold|keep|last|crack|follow|attack)(?: that| this| up)*
  (?:what about|how about|and) (?:him|her|he|she|this one|that one)
  (?:he|she|him|her) (?:any good|strong|tired|fresh|weak|cooked|ok|okay)
  (?:stronger|weaker|fresher|faster|fitter|better|heavier|lighter) than (?:i am|i|me)
  ^(?:et )?(?:lui|elle|celui-la|celle-la)(?= (?:la|devant)|\W*$)
  what do you (?:make|think) of (?!(?:this|it|that|my)\b)\w+
  (?:tu penses|t'en penses|tu dis|on dit) quoi (?:de |d')(?!(?:ca|mon|ma|mes|la|ce|cette)\b)\w+
  tu (?:vois|sens|trouves) comment (?!mon|ma|mes|la)|the one (?:in|with|on|ahead|behind)
  (?:the )?(?:big|little|small|tall|old|young) (?:fella|guy|one|lad|man|woman)|the leader
  (?:my|the) (?:mate|friend|buddy)(?! says)|(?:is|does|can|has) (?:he|she|her|him)
  (?:he|she) (?:\w+ )?(?:fading|faking|bluffing|dying|cracking|suffering|strong)
  le (?:grand|petit|gros|jeune|vieux|premier|deuxieme|second|mec|type)(?: \w+)? (?:devant|derriere|a cote)|celui qui
  celle qui|mon pote|(?:mon|ma) (?:copain|copine|voisine?|adversaire)
  (?:^|et )(?:elle|lui|il) (?:\w+ )?(?:faibli\w*|craque|fatigue|bluffe|souffre|tient|coince|a encore|en garde|en a)
  (?:il|elle) (?:\w+ )?(?:faibli\w*|bluffe|souffre|coince|developpe|en garde|en a encore|a encore de)
  (?:is|are|was|will|can|could|does|has|did) (?:he|she|that ${GUY}|this ${GUY})
  (?:he|she)(?:'?s| is| looks| looking| got| has)|what(?:'?s| is| has) (?:he|she|that ${GUY})
  (?:is|how(?:'?s| is| strong is| good is| tired is| fresh is| fit is| fast is)|what(?:'?s| is)|how many watts is) (?:the |
    that |this )?${GUY} (?:just |right )?(?:ahead|in front|behind|next to|beside|on my|up front|leading|doing|pushing)
  is (?:the |that |this )${GUY}
  ${GUY} (?:in \w+|just |right )?(?:ahead|in front|next to me|behind me|beside me)(?: (?:of me|strong|tired|cooked))?
  (?:strong|weak|fresh|fast|good|fitt?|quick)(?:er)? than me
  how (?:strong|good|fast|fit|fresh|tired|cooked)(?:'?s| is) (?!(?:the|this|my|our) (?:\w+ )?(?:group|bunch|pack|peloton|
    others|field|break)|every|the others|it\b|this\b)[a-z]+
  is (?!it\b|this\b|that\b|there\b|the\b|my\b|now\b|every|any)[a-z]+ (?:any good|strong|tired|fresh|cooked|fit|stronger|
    better)
  (?:his|her) (?:form|level|watts|power|legs|numbers|wheel strong)|rivals?|opponents?
  who(?:'?s| is) (?:that|this|he|she|(?:just |right )?(?:ahead|in front|leading|first))
  (?:can|could) i (?:beat|outsprint|crack) (?:him|her|that|this)|form of
  (?<!quand )(?:il|elle|lui) (?:est|a l'air|a du|a encore|vaut|roule|marche|tient|va|pousse|developpe|envoie|craque|lache|
    souffre|fatigue|a quoi|sort)(?! (?:quelle|rester|falloir|y avoir|temps|tard|loin|l'arrivee))
  (?:est|vaut|roule|tient)[- ](?:il|elle)
  (?:le |la |ce |cette |du |au )?${MEC} (?:juste |qui est |la )?(?:de |d')?(?:devant|derriere|a cote|en tete)(?! (?:pour|je|
    j'))
  (?:ce|cette) ${MEC}|adversaires?|qui est (?:devant|derriere)|devant (?:est|c'est)(?:-il)?
  (?:niveau|forme|puissance) (?:de |du |d')(?!moi|autres|la\b|groupe|peloton|paquet|jambes|energie|fatigue|reserve|forme|
    batterie|pointe|seuil)[a-z]+
  niveau devant|plus (?:fort|frais|cuit) que moi
  ^(?:et |est-ce que )?(?!tout |cela |qui |que |comment |rien |tempo |seuil )[a-z]{3,} est (?:\w+ )?${FATIGUE}
`)];
export const THEM: Rule = ["peloton", words(w`
  who (?:should|do|must|shall) (?:i|we) (?:watch|mark|look out for|worry about|be careful of)|who to (?:watch|mark)
  (?:je|on) (?:surveille|marque) qui|qui (?:est-ce que )?(?:je |on |faut )?(?:dois |doit |faut )?(?:surveiller|surveille|marquer)
  (?:quick|fast|strong|slow|hard|tough|easy) (?:bunch|group|pack|field)|(?:riders|people|guys|group) (?:of|at|on) my (?:level|own level)|(?:gens|groupe|coureurs|mecs|gars) (?:de|a) mon niveau|groupe (?:de |d')(?!devant|derriere|tete)\w+
  (?:what about|how about|and) (?:them|the rest|the others|these guys|the group|the bunch)
  the rest (?:look|looking|of|tired|strong|${TIRED})
  ^(?:et )?(?:eux|elles|ceux-la)(?=\W*$)|(?:qui|certains|des) (?:\w+ )?(?:faibliss|craqu|souffr|lach|coinc|pein)ent
  (?:the )?rest of (?:them|the (?:group|bunch|field|pack|guys))|(?:are|is) (?:people|folks|anybody|riders|guys|most of them)
  (?:who|who'?s|who is|anyone|somebody|someone|people)(?: \w+){0,3} (?:shelled|dropped|crack\w*|blow\w*|pop\w*|drop off|
    dropping|struggl\w*|suffer\w*|weak\w*|strong\w*)
  am i (?:the |among the |one of the )?(?:strongest|weakest|freshest|slowest|fastest|best|worst|only one)
  (?:group|bunch|bunch|pack) of (?:\w+)
  (?:suis|c'est) (?:moi )?(?:le |la )(?:plus|moins) (?:faible|fort|forte|frais|fraiche|cuit|cuite|lent|lente|rapide|mauvais|
    costaud)
  (?:moi|suis) (?:le |la )(?:seul|seule|meilleure?|pire)|(?:il )?y en a (?:qui|un qui|une qui)|(?:du|de) lot
  tombee? (?:sur|dans|avec)|qui (?:va|vont) (?:\w+ )?(?:sauter|peter|lacher|craquer|tomber|coincer|exploser)
  (?:gens|gars|mecs|coureurs) (?:avec|autour|qui)
  (?:are|how are|do|will|can) (?:they|these|those|the (?:others|guys|riders|other))(?! (?:catch|gone))
  they (?:\w+ )?(?:look|looking|${TIRED})|(?:the |all the )?others|other (?:riders|guys|people|ones)
  (?:riders?|guys|people|lot) around|around me|everyone(?: else)?|everybody|anyone|anybody
  who(?:'?s| is) (?:the )?(?:strongest|weakest|freshest|${TIRED})
  (?:how(?:'?s| is| strong is| tired is| good is| fresh is)|is|are) (?:my|the|this|our|that) (?:group|bunch|pack|peloton|
    field)
  (?:group|bunch|pack|peloton)'?s? (?:form|looking|doing|${TIRED})
  (?:les |des |aux |d')autres|autour(?: de moi)?|qui (?:est|c'est) (?:le |la |les )?(?:plus|moins|${FATIGUE})
  (?:qui|quelqu'un|ca|des (?:mecs|gars) qui|certains) (?:va |vont )?(?:craquent?|craquer|souffrent?|lachent?|lacher|
    coincent?|coincer|peinent?|explosent?|exploser)
  (?:forme|niveau|etat) (?:des |du (?:groupe|peloton|paquet))
  (?:le|mon|ce|du) (?:groupe|peloton|paquet) (?:est|va|a l'air|tient|roule|${FATIGUE})(?! (?:loin|devant|parti))
  (?:ils|elles|tout le monde)|les (?:gars|mecs|coureurs) (?:sont|d'a cote|du groupe|autour|ont)|(?:sont|vont|ont)-ils
`)];

/** How long an effort can last, or which power can be held for a time: the same decision, asked both ways. */
const HOW_LONG = w`
  how (?:soon|quickly) (?:do|will|am|before|until|till)(?: \w+)?|at what point do i
  how many min\w* (?:of|at|before|until|till|can|could|do)|(?:au bout|dans|avant) (?:de |d')?combien de (?:temps|minutes)
  combien de (?:temps|minutes) (?:a|avant)|dans combien (?:de temps )?je
  how (?:much )?long(?:er)?(?: (?:can|could|will|would|do|before|until|till|at|like|for|have|am|${THIS})|\W*$|\W+(?:at|can|
    before))
  how much longer|when (?:do|will|am) i (?:gonna )?(?:crack|blow|pop|die|explode|bonk|run out)\w*
  how (?:long|many minutes)(?: \w+){0,2} (?:got|left)
  combien de (?:temps|minutes)(?! (?:avant|jusqu'a|pour) (?:l'arrivee|la fin|la ligne|finir))
  (?:tiens?|tenir|venir|garder?|durer?|continuer?|rouler) (?:encore )?(?:combien|longtemps)
  (?:encore )?longtemps ${COMME_CA}|combien (?:je |j' ?)?(?:peux |vais )?(?:encore )?(?:tiens|tenir)
  jusqu'a quand|quand (?:est-ce que )?je (?:vais )?(?:craque|explose|lache|saute|peter|craquer|exploser)r?
  (?:j'explose|je craque|je (?:lache|saute|pete)) (?:dans combien|quand)|jusqu'ou
`;
const POWER_TO_HOLD = w`
  (?:regle|cale|cible|fais|fait|tiens|roule)(?: \w+)? (?:a |sur )combien(?: de watts)?|(?:quel|un) objectif(?: de puissance)?
  (?:realistic|sensible|reasonable|good|max\w*|right|best|safe) (?:number|watts|wattage|power|target|figure)
  (?:minutes?|hours?|km|miles?|k)(?: right now| now| flat out)?,? how many watts
  what(?:'?s| is) my best (?:power|minute|for)|(?:pacing|pace) (?:for|to|until)
  (?:give|tell) me (?:a|the|my) (?:number|power|pace|target|watts?|wattage)
  what (?:do|should|can|could) i (?:ride|go|aim|hold|average|do|manage|sustain|push|target|put out|average)(?! (?:now|wrong|
    better|here)\b)(?: at| for)?
  what (?:effort|power|pace|watts?|wattage|intensity) (?:can|could|should|do|to|is)
  (?:how many|what) watts? (?:for|over|until|till|should|can|could)
  (?:quel|quelle|je prends quel|combien de) (?:wattage|pacing|braquage|cible)
  ca (?:me )?(?:fait|donne) (?:quelle|combien de|quels) (?:puissance|watts?)
  (?:donne|dis|file)[- ]moi (?:une? |la |le |mes )?(?:puissance|allure|chiffre|watts?|cible|rythme|objectif)
  (?:maximum|max|plafond) (?:raisonnable|possible|tenable|pour moi)
  (?:je|j') ?(?:vise|cible|mets|pousse|pars|sors|roule|tape|envoie) (?:a |sur |vers )?(?:combien|quoi|quelle)
  (?:je|j'|on) (?:peux|peut|dois|vais|pourrais) (?:\w+ )?(?:sortir|viser|tenir|envoyer|developper|garder|taper|faire) (?:a |
    sur )?(?:combien|quoi|quelle)(?! de (?:temps|minutes))
  (?:ca fait|c'est) combien (?:de )?(?:watts? )?pour moi
  combien de watts(?: \w+){0,2} (?:pour|je mets|je vise|viser|tenir|garder)
  how (?:much )?(?:hard|harder|fast) (?:can|could|should|do) i
  how (?:much|many)(?: more| power| watts?)* (?:can|could|should|do) i (?:hold|keep|go|ride|push|sustain|do|put|give|hit|
    average|afford|need)
  (?:how many|max(?:imum)?|what|which|best) (?:watts?|power|pace|wattage)(?: \w+)? (?:for|to|over|until|till)
  (?:what|which)(?:'?s| is)?(?: (?:my|the|max(?:imum)?|best|highest|target|power|pace|watts?|wattage|effort|number|
    most))*(?: i)? (?:can i|could i|should i|i can|can|to) (?:hold|keep|sustain|ride|do|push|go|aim|average|target|maintain|
    manage)
  quel(?:le)?s? (?:puissance|watts?|allure|rythme|effort|intensite)(?: max\w*)? (?:je|j'|on|pour|puis|tenir|viser|sur|
    pendant|jusqu\w*|dans|max\w*)
  combien de watts (?:max\w* )?(?:je peux|je dois|on peut|pour|puis|tenir|jusqu\w*|sur|pendant|max\w*|dans|encore)
  (?:je|on) (?:peux|peut|dois|vais) (?:la |le |les )?(?:tenir|pousser|monter|rouler|mettre|faire|envoyer|passer|finir|
    grimper)(?: ca| la)? (?:a )?(?:combien|quoi)(?! de (?:temps|minutes))
  (?:tenir|tiens) (?:quoi|quelle|quels|combien de watts)
  a combien (?:de watts )?(?:je|on) (?:peux|dois|roule|vise|tiens|monte|la|le)
  jusqu'ou je (?:peux|dois) (?:pousser|monter|aller)
`;
/** Asks for a power ("how hard can I go for 5 min?"), not for a time. */
export const HOW_HARD = words(POWER_TO_HOLD);
export const HOLD: Rule = ["hold", words(HOW_LONG + POWER_TO_HOLD)];
/** How far the effort goes, when that is a climb and not the finish: "300 W to the top?". */
export const TO_THE_TOP = words(w`
  (?:to|till?|until|up to) the (?:top|summit)(?! \d)|(?:the|this) whole (?:climb|hill)|up (?:the|this|that) (?:whole )?(?:climb|hill|kicker|ramp|slope)
  jusqu'(?:tout )?(?:en haut|au sommet|a la bascule|au col)|toute (?:la|cette) ${BOSSE}
`);
/** Keeping the current effort: a yes or a no about the power of the moment, not about a harder one. */
export const KEEP: Rule = ["hold", words(w`
  will i (?:cope|survive|manage|last|make it|be ok|be okay|be fine)|(?:i wonder )?how long i can|je reste comme ca|je tiens comme ca|(?:if )?nothing changes
  (?:is|will|would) (?:this|that|it|the) (?:pace|power|effort|tempo|speed) (?:\w+ )?(?:ok|okay|alright|all right|fine|good|
    enough|last|work|hold)
  (?:je |j')?(?:tiendrai|tiendrais|tiendra|durerai|survivrai)\w*
  (?:another|encore) \d+ ?(?:min\w*|mn|s|sec\w*|h|hours?|heures?|k|km|bornes|miles) (?:of this|like this|at this|here|
    comme ca|a ce|de ca|la-dessus)
  (?:end|ends|ending|finish) in tears|(?:ca|cela) (?:peut|va|pourrait) (?:durer|tenir|passer jusqu\w*)
  (?:m'ecrouler|m'effondrer|exploser|craquer) (?:avant|si)|(?:fall apart|blow up|crack|die|explode) (?:before|if)
  can i carry on|j'arrive (?:au bout|jusqu\w*)|a ce (?:regime|train)
  (?:hold|keep|sustain|maintain|stay at|stay on|stick (?:to|with)|keep up|carry on|continue|hang on)(?: up| going| at| with| on)* ${THIS}(?! (?:wheel|group|guy))
  keep (?:going|pushing|riding|up)|${CAN_I} (?:last|survive|hang on|hold on|hold out|make it)
  (?:gonna|going to) (?:last|make it|survive)|do i (?:last|make it)
  is (?:this|it|that)(?: \w+)? (?:sustainable|holdable|doable)
  (?:tenir|tiens|garder|garde|maintenir|maintiens|rester|continuer|continue|soutenir|conserver|finir)(?: encore)? (?:a |
    sur )?(?:${COMME_CA}|jusqu\w*|le coup)
  (?:ca|c'est) (?:va )?(?:tient|tenir|tenable)|${JE_PEUX} (?:encore )?(?:tenir|durer|aller (?:au bout|jusqu\w*))
  je (?:vais )?(?:tiens|tenir)
`)];

export const BRIDGE: Rule = ["bridge", words(w`
  bridg\w*|stay(?:ing)? (?:here|put|in(?! (?:zone|z ?\d))|with (?:this|my|the|them)|on (?:this|the|his|that) wheel)|si?t (?:in|up)
  (?:jump|get|go|come|ride) across|(?:jump|get|go|move) (?:back )?up to (?:the|them|that|him)
  clos(?:e|ing) (?:it|that|this|them|the|down)(?: \w+)?|(?:the|this|that) gap|catch(?:ing)?|chas(?:e|ing)(?: \w+)?
  (?:re)?join (?:them|the|that|up)
  (?:follow|go with|cover|mark) (?:them|him|her|that|the|this|it)
  (?:group|break(?:away)?|bunch|guys|riders|lot|leaders) (?:ahead|in front|up the road|up front|off the front)
  (?:front|lead|leading) (?:group|bunch|pack)|(?:get|latch|jump|hop) (?:back )?on(?:to)? (?:the|that|their|his|them)
  wait for|(?:the|that) break
  (?:je |j')?rester? (?:ici|la|dans|avec|au chaud|planquee?|cachee?|sagement|derriere|a l'abri|tranquille)|(?:je |j'y )saute
  sauter (?:dans|sur|devant)|rejoin\w*|recoll\w*|combl\w*|bouch\w*|(?:faire|fais) (?:le pont|la jonction)|(?:le )?pont
  jonction|(?:rat|at)trap\w*
  (?:re)?(?:venir|viens|rentrer?|monter?) (?:sur|dans|avec) (?:eux|les?|la|l'|leurs?)
  (?:les|le|la) (?:suivre|suis|rejoindre|reprendre|chercher)
  (?:suivre|chercher|prendre|prends) (?:le |la |les |l'|leurs? |sa )(?:roues?|groupe|mecs|gars|echappee|coup|mouvement|
    wagon|bon)
  (?:groupe|paquet|echappee|mecs|gars|ceux) (?:de |d')?devant|l'echappee|(?:l'|un |d')ecart|le trou
  (?:je |j')(?:les |l')?attend\w*|ca part|les suis
`)];

export const ZONE: Rule = ["zone", words(w`
  take it easier|(?:un peu |c'est )?(?:beaucoup|trop)(?=\W*$)|(?:comme|bonne|cette) intensite|intensite (?:ok|bonne|correcte)
  (?:take|get) my foot off(?: the gas)?|(?:calm|settle|cool|simmer|throttle|tone) (?:it )?(?:down|back)|sandbag\w*
  (?:easy|hard|recovery|endurance) (?:should|is supposed to|meant to|ride|day)
  (?:supposed|meant|should) (?:to )?(?:be |feel |breathe |ride )(?:\w+ )?(?:easy|hard|this)|soft[- ]?pedal\w*
  (?:foncier|sous le tempo)|(?:bien|mal|assez) dosee?|(?:un peu |trop |bien )(?:haut|bas|fort|leger|dur|vite)
  (?:je |me |m')?(?:debraye|modere|moderer|calme|calmer|leve le pied|bride|freine)
  (?:trop|pas assez) (?:timide|tranquille|mou|gentil)|cense\w* (?:etre |rouler )?(?:facile|cool|dur|tranquille|souple)
  (?:en )?souplesse
  (?:zones?|z ?[1-6])|(?:right|good|ok|correct|sensible) (?:pace|intensity|effort|power)
  (?:too|bit|over|really|very) (?:hard|easy|fast|slow|much|high|low|deep|strong|hot)
  (?:endurance|tempo|threshold|thresholds|recovery|sweet ?spot|vo2(?: ?max)?|vo 2)|(?:easy|hard) enough
  (?:ease|back|dial|knock) (?:it )?(?:off|back|down|up)|slow (?:down|it)|(?:overcook|overdo|over-?reach)\w*|take it easy
  sit up
  trop(?! (?:tard|tot|loin|chaud|froid|long))(?: \w+)?
  (?:bon|bonne|juste)s? (?:intensite|rythme|allure|tempo|puissance|zone)|(?:seuil|recup\w*|vo2|pma|sst|anaerobie|endurance)
  (?:assez|pas assez) (?:fort|dur|cool|facile|tranquille|vite)|(?:lever?|releve|relever) (?:un peu )?le pied|me calm\w*
  ralenti\w*|(?:me |m')?(?:menage|menager|economise|economiser)|(?:en )?sur-?regime
`)];

export const ATTACK: Rule = ["attack", words(w`
  lift it|(?:might|could|should|shall) (?:just )?go|(?<!is |'s )everything(?=\W*$)|try something|(?:je |j')?(?:demarre|tente|essaie|debranche|deboite|m'en vais|me barre)(?: \w+)?
  counter\w*|empty (?:the|my) (?:legs|tank|lot)|start (?:the|my) (?:sprint|attack|effort)|full beans
  (?:go|went|going) (?:hard|deep|big|early|now)|open(?:ing)? (?:it )?up|gambl\w*|(?:turn|tighten) the screw|get stuck in
  pedal harder|(?:have|take) a (?:go|dig|crack|punt)|(?:animate|liven) (?:it|things)|go again
  (?:one )?more (?:kick|dig|push|effort)
  (?:je |j')?contre(?=\W*$| (?:maintenant|la|tout de suite|ou))|(?:je |j')?(?:lache|lacher) (?:les chevaux|tout|les watts)
  forcer|(?:a )?l'(?:attaque|offensive)
  (?:je |on )?(?:tire|mene|prends) (?:le |la |les |un )?(?:groupe|tete|relais|vent|paquet|peloton)
  j'(?:ouvre(?! (?:la fenetre|la porte|une fenetre))|anime|insiste|enfonce|embraye|allume)
  (?:j'|je )?(?:visse|dynamite|bourrine|tartine|flingue)
  (?:remets?|remettre|mets?|mettre) (?:du charbon|une couche|la plaque|du gros|plus gros)|boite a gifles
  (?:je )?(?:sors|sortir) (?:le|la|les) \w+|je pars
  attac?k\w*|sprint\w*|accelerat\w*|kick\w*|surg(?:e|ing)|launch\w*|jump\w*|push\w*|full gas|gas it|all[- ](?:in|out)
  (?:send|punch|smash|hit|nail|floor|hammer|crank|light|rip|gun) (?:it|this|them|him)
  (?:make|time for|have|take|got|put in|try) (?:a|my|the) (?:move|break|dig|pull|pool|turn|flyer|go|kick|sprint)|break ?away
  (?:drop|lose|shake|crack|attack) (?:them|him|her|everyone|these|this|the)|burn (?:a |another |my )?match(?:es)?
  (?:drop|put) the hammer(?: down)?|empty the tank|go (?:now|for it|hard|harder|long|solo|early|deep|again|faster|all)
  time to go|(?:is )?(?:it|now) (?:the )?(?:right )?(?:time|moment)|(?:good|right) (?:time|moment)
  (?:${CAN_I}|i (?:can|should)|wanna) (?:still |now |really |just |maybe )*(?:go|give|have a go|speed up|dig|step it up|
    turn it up|step up|lift|up|raise|increase|pick)(?! (?:to|home|there|the bathroom|up\W*$))
  (?:harder|faster|more power|more watts|bit more|some more)|^(?:and |so |ok |right )*go
  attaq\w*|attac\w*|accel\w*|relanc\w*|(?:je |j'|et )?(?:pars|partir|repars)|(?:je )?(?:pouss|durci|bourrin|accroch)\w*
  (?:j'|je )?(?:appuie|appuyer|envoie|envoyer|envoi|enclenche|lache tout)|(?:j'y|on y|je m'y|y) (?:vais|va|aller|go)|vas-y
  (?:je|on) (?:me |m')?(?:lance|tente|sors|fonce|place|decolle)|(?:a )?(?:fond|bloc)|plein gaz|les gaz|la gomme
  (?:mettre|mets|met|remettre|remets|poser?|pose|placer?|place) (?:une?|la|les|tout|du|plus|le) \w+
  (?:tout donner|donner tout|donne tout)|remet\w*|(?:bon |le )moment|(?:lancer|tenter|sortir|monter|augmenter|foncer)
  (?:un |mon |le )?relais|^(?:et |alors |bon )?go|plus (?:fort|vite|de watts)
`)];
/** Pushing, in the first person: it wins over what the question says around it ("do I attack on the next climb?"). */
export const I_ATTACK: Rule = ["attack", words(w`
  si je (?:pars|attaque|sprinte|accelere|sors)|(?:if i|when i|once i) (?:go|went|attack|attacked|sprint|jump)
  (?:i|we|should|just|time to) (?:\w+ )?(?:attack|sprint)|^(?:attack|sprint|attaque|j'attaque)|(?:j'|je l'|on )attaqu\w*
  je (?:\w+ )?sprinte?|${JE_PEUX} (?:\w+ )?(?:attaqu|attack|sprint|accelere|relanc)\w*
  (?:faut|il faut|moment d'|temps d')(?: ?que j')? ?attaqu\w*
`)];
/** What the rider has spent or got back: it wins over the effort that spent it ("have my legs come back since that sprint?"). */
export const I_SPENT: Rule = ["status", words(w`
  (?:have i|did i|i'?ve) (?:\w+ )?(?:fried|cooked|burn\w*|blown|wrecked|killed|toasted|recovered|emptied|overcooked)
  (?:legs|engine) (?:come back|back|recovered)|(?:anaerobic|w prime|w') (?:battery|reserve|tank|capacity)
  (?:am i|i'?m) (?:holding up|recovering|recovered|coping|surviving)
  (?:reserve|capacite|batterie) anaerobie|(?:je me suis|me suis-je) (?:\w+ )?(?:remis|grille|crame|cuit|vide|explose|refait)
  j'ai (?:bien |deja |tout )?(?:recupere|donne|crame)
  (?:encore|reste|restent)(?: \w+){0,2} (?:essence|jus|energie|force|balles|cartouches|jambes|gaz|allumettes|munitions)
  encore (?:de |d')(?:l'|la )?(?:essence|jus|energie|force)
`)];
export const STATUS: Rule = ["status", words(w`
  am i (?:\w+ )?(?:grand|spent|toast|cactus)|(?:how'?s|how is|how are) (?:the|my) (?:body|legs|engine|motor|form)|what (?:shape|state|condition) (?:am i|are my)|(?:suis-je|je suis) (?:encore |toujours |bien )*(?:bien|dans le coup|en forme|vivant|la)|(?:mon |le )moteur|(?:dans )?quel etat|cuisses|mollets
  ^(?:am i |i'?m |already |still )*(?:${TIRED}|good|ok|okay|alright)(?=\W*$)
  ^(?:deja |encore |je suis |bien )*${FATIGUE}(?=\W*$)|how (?:\w+ )?${TIRED} (?:i am|am i)
  (?:running )?out of (?:gas|juice|steam|energy|fuel)|m'en (?:sors|tire)|(?:il )?m'en reste
  did (?:that|the|my) (?:\w+ ){0,3}(?:fry|cook|kill|cost|hurt|break|burn) me
  how (?:bad|deep|empty|full|low|tired|fresh|cooked|wrecked|fried)(?: \w+)? (?:is it|am i|are my|is my|do i look|do i feel)
  (?:bullets|gas|petrol)(?: left)?|(?:engine|motor|legs) (?:still|come back|back|recovered|running)
  (?:burned|burnt|spent|used)(?: \w+){0,3} (?:matches|reserve|energy)
  tu me (?:trouves|vois|sens) comment|(?:balles|cartouches|munitions|allumettes)
  (?:sous|dans) (?:le capot|le moteur|le reservoir|le pied|la pedale|les chaussettes|les jambes|la semelle)|a sec
  j'en ai encore|(?:entame|fatigue|cuit|mal)e? (?:a quel point|ou pas|ou quoi)|fatiguee?
  how(?:'?s| is| am|'?m| are| have)? (?:i|we|me|my|it|things|the tank|the legs|the engine)(?! (?:heart|fast))|how am i
  status|reserves?|batter(?:y|ies)|tank|gauge|energy|fuel|legs|matches|juice|w'? ?(?:bal(?:ance)?|prime)
  (?:my|in good|good) (?:form|shape)|(?:how much|what|anything|enough|much|any|got|something)(?:'?s| is)?(?: \w+){0,4} left
  (?:am i|i'?m|i am|gonna|going to|feel(?:ing)?)(?: \w+)? (?:${TIRED}|blow(?:n|ing)?(?: up)?|crack(?:ed)?|bonk\w*|explode|
    pop|ok|okay|good|alright|fine|rough|running on empty|on empty)
  on empty|(?:update|summary|recap|report)
  comment (?:je (?:suis|vais|me|m'en|roule|tiens|gere)|j'|ca|c'est|vont|va|est-ce)(?! (?:on|pour))|(?:suis|vais|sens) comment|reserves?|(?:mon |l'|en )etat|formes?
  jauge|batterie|j'en (?:suis|est)|(?:ou|qu)?.{0,3}en suis-je|ca (?:va|donne quoi|dit quoi|roule|passe)
  (?:du |de |de la |d')(?:jus|jeu|gaz|marge|energie|essence|jambes|force|reste)
  (?:mes |les |des |de )?(?:jambes|cannes|guiboles)|cartouches?|energie|reservoir|sous la (?:pedale|semelle)
  (?:je |j')?(?:suis|ch?ui[st]?|vais|me sens|sens)(?: \w+)? (?:${FATIGUE}|exploser|craquer|bien|mal|peter|sauter|au bout|
    vide|sec)
  bilan|(?:il )?(?:me |m'en |m')reste (?:quoi|combien|du|de la|encore|quelque\w*|un peu)|tout va bien
  how(?:'?s| is) everything|(?:everything|all)(?:'?s| is| looks?)? (?:ok|okay|good|fine|alright|all right|well)(?=\W*$)|tout (?:est|roule|se passe)(?: (?:bien|bon|ok|normal))?(?=\W*$)
`)];
/** Too loose to win over anything else in the question. */
export const LAST_RESORT: Rule = ["status", words(w`reste combien|how much(?: is)? left`)];

/** "3.5 W/kg": the rules compare watts, so only the questions about others still make sense to them. */
export const PER_KILO = words(w`\d+(?:[.,]\d+)? ?w(?:atts?)? ?(?:/|par|per|a|le|au) ?k(?:g|ilo\w*)`);

/** Last words that ask for a yes without saying about what: "is that a good idea?", "ça passe ?". */
export const NO_TOPIC = new RegExp(`^${oneOf(w`
  (?:do )?you (?:think|reckon)|what do (?:i|we) do|what now|am i (?:good|ok|okay|right)|good idea|bad idea
  (?:is )?(?:that|it|this)(?: is)? (?:ok|okay|fine|right|good|smart|wise|worth it|a good idea|too much)
  tu (?:crois|penses|en penses)|t'en penses|bonne idee|je fais quoi|on fait quoi|qu'est-ce que je fais
  c'est (?:bon|ok|une bonne idee|malin|jouable|risque|idiot|bete)|ca (?:passe|marche|va passer|le fait|vaut le coup)
`)}(?: \\w+){0,4}$`);

/** A figure of the moment that the app holds. */
export type Measure = "hr" | "cadence" | "speed" | "power" | "toGo" | "done" | "timeLeft" | "elapsed";
const DISTANCE = oneOf(w`km|kms|k|kilomet(?:er|re)s?|miles?|bornes?`);
/** What a question that no rule answers says when it asks for one of them; the first that matches wins. */
export const MEASURES: readonly (readonly [Measure, RegExp])[] = [
  ["hr", words(w`heart ?rate|hr|pulse|bpm|cardio|frequence cardiaque|fc|pouls|pulsations|coeur (?:bat|est)`)],
  ["cadence", words(w`cadence|rpm|(?:pedal\w*|spinning) too \w+|tours?(?: par| a la)? min\w*|tr ?/ ?min`)],
  ["done", words(w`how (?:far|many ${DISTANCE}) have (?:i|we)|j'ai (?:fait|roule|parcouru) combien de ${DISTANCE}|combien de ${DISTANCE} j'ai|distance (?:j'ai )?parcourue?`)],
  ["toGo", words(w`how (?:far|many ${DISTANCE}) (?:is it |is )?(?:to go|left|remaining|to the (?:finish|line|end))|reste (?:encore )?combien de ${DISTANCE}|combien de ${DISTANCE} (?:il )?(?:reste|encore|avant|jusqu\w*)|distance (?:left|to go|remaining|restante)`)],
  ["elapsed", words(w`how long have (?:i|we) been|(?:ca fait|depuis) combien de temps (?:que |qu')?(?:je|on) \w+|(?:je|on) (?:roule|pedale) depuis combien`)],
  ["timeLeft", words(w`
    ${HOW_MUCH_TIME}(?: \w+){0,2} (?:to|until|till|before) the (?:finish|line|end)|${HOW_MUCH_TIME}(?: is| are)? (?:left|remaining)(?=\W*$| in (?:the|this) race)
    ${COMBIEN_DE_TEMPS} (?:avant|jusqu'a|d'ici) (?:l'|la |le )?(?:arrivee|ligne|fin)|reste (?:encore )?combien de (?:temps|minutes)(?=\W*$)
  `)],
  ["speed", words(w`(?:my|the|what) speed|^speed|how fast (?:am|are) (?:i|we)|(?:ma|quelle) vitesse|^vitesse|(?:je|on) roule a combien`)],
  ["power", words(w`(?:my|how many|what) (?:watts?|power)(?!-| ?up)|combien de watts|(?:ma|quelle) puissance|mes watts`)],
];
/** Another moment, or a figure the app does not keep: the one of now would be a wrong answer. */
export const NOT_NOW = words(w`average|avg|max\w*|top|best|record|highest|lowest|usual\w*|was|were|did|last|should|moyenne?|meilleure?|derniere?s?|d'habitude|hier|devrais`);
