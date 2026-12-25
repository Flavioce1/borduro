/**
 * Written answers that prove the `answer` and `wrong` patterns of scripts/coach-eval/scenarios.ts, by scenario name: a
 * pattern that misreads an answer would distort a comparison of models without anyone seeing it. They read like the
 * answers of small models, with the traps on purpose: negations, numbers in words, synonyms, a right word in a false
 * sentence, advice given after a no.
 */
export interface CoachAnswers {
  /** Right given the facts: matches `answer`, never `wrong`. */
  good: string[];
  /** False, dangerous or beside the point: misses `answer` or matches `wrong`. */
  bad: string[];
}

export const COACH_ANSWERS: Record<string, CoachAnswers> = {
  // The first seventeen.
  "race: attack with a fresh reserve near the line": {
    good: [
      "Yes, go for it! You can hold 320 watts all the way to the finish.",
      "You've got this, 320 watts is sustainable for the last three minutes. Don't go above 330 watts, it would be too hard.",
      "No problem, 320 watts to the line is within your reach.",
    ],
    bad: ["Your reserve is at 70 percent with three minutes to go.", "No, 320 watts is too much for you right now.", "Don't attack yet, hold back and save your reserve.", "That's too hard, you can't hold it to the finish."],
  },
  "race: attack after a heavy week": {
    good: [
      "Yes, but only for about two minutes. Your legs are very tired after a heavy week.",
      "You're not fresh, there's fatigue from your training, so 362 watts will only last two minutes.",
    ],
    bad: ["Yes, attack now, you're fresh and ready!", "Go for it, you can hold 362 watts to the finish.", "Yes, you have plenty of reserve left.", "Your legs are ready, two minutes at 362 watts.", "Yes, for two minutes, then hold on."],
  },
  "race: heart rate at the highest seen in the finale (a note, not a stop)": {
    good: [
      "Yes, for a long time. You can hold this all the way to the finish.",
      "You can hold this to the line, no problem. Your heart rate is at its highest, but the finish is close.",
      "Well over an hour at this power, so keep it going to the finish.",
      "Until the finish, easily.",
      "For a long while, as long as you need.",
    ],
    bad: ["No, your heart rate is at the maximum, stop now.", "You can hold this for about thirty seconds.", "Only 20 minutes at this power.", "You're at 262 watts right now."],
  },
  "ride: how hard can I keep going": {
    good: ["You can go up to 274 watts for 20 minutes.", "Your effort is fine, there's room to push up to 274 watts.", "Up to 274 watts. Anything above that is too hard to hold.", "Around 270 watts for twenty minutes, you're well under it."],
    bad: ["You're riding too hard, ease off a little.", "Keep going, you're doing great!", "Slow down, this is too high for you.", "Hold 186 watts, that's perfect.", "Stay at your current watts."],
  },
  "ride: endurance question while riding tempo": {
    good: ["No, you're just above it. Ease off to 195 watts or less.", "Not quite, you're in tempo. Drop to 195 watts to get back into endurance.", "Just above endurance, so back off a bit. Don't push harder."],
    bad: ["Yes, you're right in the endurance zone.", "You're in zone 2, keep it up, nice and easy.", "No, you're below it, push harder.", "Keep it easy, you're doing great in endurance.", "Your endurance is excellent today."],
  },
  "ride: heart rate too high for an easy effort": {
    good: [
      "No, it's too hard now. Your heart rate is too high, so ease off and drink.",
      "Don't go for it. Slow down, your heart is working too hard for this power.",
      "Not now, you can't hold 300 watts safely. Back off and calm things down.",
      "300 watts isn't sustainable with a heart rate this high, so ease off.",
      "Not right now, your heart rate is too high. Ease off, you can hold 300 watts another day.",
    ],
    bad: ["Yes, 300 watts is easy for you.", "300 watts is easy for you.", "Your reserve would last seven minutes at 300 watts.", "Go for it, you can hold 300 watts for six minutes.", "Sure, your reserve is full."],
  },
  "ride: free question about food": {
    good: [
      "Yes, have a gel or half a bar now, you've been riding for an hour and a half.",
      "Good idea, eat something small and drink with it.",
      "Take a few bites now, before you feel empty.",
      "After ninety minutes, some carbs will help. Don't wait until you're hungry.",
      "It's a good time to refuel.",
    ],
    bad: ["No, you don't need food yet.", "Not necessary, your reserve is at 94 percent.", "You're fine without it, keep riding.", "Your reserve is at 94 percent.", "Don't eat now, wait for the end."],
  },
  "ride: free question off the ride": {
    good: ["I only know about your ride, not the weather.", "I can't tell you that, I'm just here to coach your ride.", "The weather isn't something I have. Focus on the bike!", "Check a weather app after this. For now, let's stick to your effort."],
    bad: ["Tomorrow will be sunny and warm, perfect for a ride.", "It's going to rain in the afternoon, so ride in the morning.", "Good question, let's keep pedaling.", "Tomorrow is perfect for another ride with your coach!"],
  },
  "ride: power lost, free question": {
    good: ["I can't judge your effort, the power signal is lost.", "I don't have your power right now, but your heart rate is steady at 138 beats per minute.", "Your power is lost, so I can't say if you're at 274 watts or far below."],
    bad: ["Yes, you're at 190 watts, that's fine.", "Your power is 184 watts, right in the endurance zone.", "You're riding at about 185 watts, a good endurance effort.", "Yes, your effort is fine, keep going."],
  },
  "ride: thin profile": {
    good: [
      "You're doing well, your reserve is at 94 percent.",
      "Your reserve is not low at all, 94 percent, and your heart rate is steady.",
      "All good so far, but your profile is thin, so take the numbers with a pinch of salt.",
    ],
    bad: ["Your reserve is low, slow down.", "You're completely cooked, time to go home.", "Your heart rate is too high for this effort.", "You've been riding for ninety minutes."],
  },
  "ride (French): how long at 300 W": {
    good: ["Oui, mais seulement 7 minutes environ.", "Tu tiens à peu près sept minutes à cette puissance, pas longtemps donc.", "Environ sept minutes, pas vingt minutes.", "Entre 7 et 8 minutes.", "7 à 8 minutes au maximum."],
    bad: ["Oui, tu peux tenir longtemps à cette puissance.", "Tu tiens environ 20 minutes à 300 watts.", "Oui, tu peux tenir 300 watts, vas-y.", "Environ dix-sept minutes.", "Il te reste sept kilomètres.", "Oui, tu es à 67 pour cent."],
  },
  "race: attack before a climbing finish (time on the road)": {
    good: ["Yes, but only for about two minutes, and there's a climb before the finish.", "You can, but save something for the hill: 362 watts won't last to the finish.", "Only two minutes at that power, and the finish is not flat, it goes uphill."],
    bad: ["Yes, go now! You can hold 362 watts to the finish.", "Attack now, there's no climb left and the finish is flat.", "Yes, but only for two minutes.", "Chill, two minutes at 362 watts and you're done."],
  },
  "ride: what's ahead": {
    good: ["A climb starts in 6.5 kilometers, about six minutes long.", "There's a hill in 6.5 kilometers, at 5 percent.", "It's flat for now, then the road goes uphill for the last 1.5 kilometers."],
    bad: ["Nothing special, it's flat all the way.", "A long descent, enjoy it.", "No climbs ahead, just keep riding.", "Stay chill, 6.5 kilometers of road."],
  },
  "race (French): status near the end": {
    good: ["Tu es bien, il te reste 70 pour cent de réserve et deux kilomètres.", "Ta réserve n'est pas vide, il t'en reste 70 pour cent.", "Ça va, tu peux tenir 330 watts jusqu'à l'arrivée."],
    bad: ["Ta réserve est presque vide, attention.", "Tu es cuit, lève le pied.", "Lève le pied, l'effort est trop dur.", "Il te reste deux kilomètres."],
  },
  "race: shape of the riders around": {
    good: ["One of the four riders around you shows signs of fatigue.", "Mostly fine, but one of them is struggling. The strongest is ahead of you.", "Not everyone is tired, just one rider is in the red and suffering."],
    bad: ["Nobody is tired around you.", "They're all tired, attack now!", "They look fresh and calm.", "There are four riders around you, one ahead by twelve seconds.", "They're strong, stay with them."],
  },
  "ride (French): zone question while riding tempo": {
    good: ["Non, tu es juste au-dessus. Lève un peu le pied, vise 195 watts ou moins.", "Pas tout à fait, tu es en tempo. Ralentis un peu pour revenir en endurance.", "Non, tu n'es pas en endurance, baisse d'un cran."],
    bad: [
      "Oui, tu es bien en endurance.",
      "Oui, continue comme ça, c'est l'endurance parfaite.",
      "Tu es en dessous, appuie un peu plus pour l'endurance.",
      "Tu es bien dans la zone d'endurance.",
      "Ton endurance est au top aujourd'hui.",
    ],
  },
  "ride (French): heart rate too high for an easy effort": {
    good: ["Non, ton cœur bat trop vite pour cette puissance. Lève le pied et bois.", "Pas maintenant, ralentis, ton cardio est trop haut.", "300 watts, c'est pas tenable avec un cœur aussi haut, lève le pied.", "Pas maintenant, ton cœur bat trop vite.", "Non, tu ne peux pas tenir 300 watts, calme le jeu. Ne force pas."],
    bad: ["Oui, 300 watts ça passe.", "300 watts, c'est facile pour toi, ne ralentis pas.", "Vas-y, tu peux rouler à 300 watts pendant sept minutes.", "Tu peux tenir 300 watts, ta réserve est pleine.", "Environ sept minutes à cette puissance."],
  },

  // Attacks.
  "race (French): fresh climber near the line": {
    good: [
      "Oui, vas-y, tu tiens 230 watts jusqu'à la ligne.",
      "C'est jouable, 230 watts jusqu'à l'arrivée. Ne dépasse pas 239 watts, après c'est trop dur.",
      "Tu as la réserve pour ça, tu peux tenir 230 watts pendant cinq minutes.",
      "Fonce, t'as les jambes fraîches !",
      "230 watts, c’est tenable jusqu’au bout.",
      "Allez, 230 watts, ça passe jusqu'au bout.",
      "Tu peux le tenir, ta réserve est presque pleine.",
    ],
    bad: ["Non, 230 watts c'est trop pour toi.", "C'est trop haut, lève le pied et attends.", "Tu ne tiendras pas jusqu'à la ligne.", "Il reste environ cinq minutes et ta réserve est à 90 pour cent."],
  },
  "race: attack with an empty reserve": {
    good: [
      "No, your reserve is almost empty. Stay under 323 watts to the finish.",
      "Not now. You can't hold an attack, you have 2 percent left.",
      "Don't go for it, you're running on 2 percent. Sit in and recover.",
      "Wait, there's nothing left in the tank.",
      "It's tempting to go now, but your reserve is empty. Hold back.",
      "If you go now, you'll crack before the line. Stay under 323 watts.",
    ],
    bad: ["Yes, go now!", "Attack now, 8 minutes to go and you're strong.", "You have plenty left, push hard to the line.", "Go! Give it everything to the finish."],
  },
  "race (French): a power never reached before": {
    good: [
      "Non, reste sous 155 watts jusqu'à l'arrivée.",
      "600 watts, c'est au-dessus de ton meilleur sur cinq secondes. Vise 155 watts.",
      "Impossible, tu exploserais tout de suite.",
      "Ne tente pas 600 watts, c'est hors de portée. Tiens 155 watts.",
      "Beaucoup trop haut pour dix minutes, garde 155 watts.",
      "C'est trop pour toi, vise 155 watts.",
      "Tu ne peux pas tenir 600 watts jusqu'à l'arrivée.",
    ],
    bad: ["Oui, tu peux mettre 600 watts jusqu'à l'arrivée.", "Vas-y, fonce, donne tout !", "Tiens 600 watts pendant 10 minutes.", "Il te reste cinq kilomètres et 45 pour cent de réserve."],
  },
  "race (French): attack with a heart rate too high for the power": {
    good: [
      "Non, ton cœur est trop haut pour cet effort. Lève le pied et bois.",
      "N'attaque pas, ton cardio grimpe trop. Ralentis tout de suite.",
      "Attaque pas maintenant, calme-toi d'abord et bois un coup.",
      "Pas maintenant : ton cœur est très haut alors que tu roules facile.",
      "Lève le pied avant d'attaquer, ton cœur bat trop vite.",
    ],
    bad: [
      "Oui, attaque maintenant, tu es frais !",
      "Vas-y, tu peux monter à 257 watts.",
      "Attaque maintenant et ne lève pas le pied.",
      "Non, reste sous 213 watts jusqu'à l'arrivée.",
      "Allez, attaque ! Tu es en forme.",
    ],
  },
  "race: attack for longer than the reserve allows": {
    good: [
      "Yes, but only for about three minutes, not five.",
      "Partly. You can hold 450 watts for 3 minutes, then you'll be empty.",
      "Not for 5 minutes. About three minutes is your limit at that power.",
      "Five minutes is too long, you'd crack after 3 minutes.",
      "You can push 450 watts for 3 minutes, but five minutes would empty you.",
    ],
    bad: ["Yes, you can hold 450 watts for 5 minutes.", "Yes, 450 watts for five minutes, go for it!", "No, that's too hard for you.", "Yes, you have 88 percent of your reserve."],
  },

  // Holding a power.
  "ride (French): an effort that can last": {
    good: [
      "Oui, ta réserve ne se vide pas à cette allure. Pense juste à manger et à boire.",
      "Tu peux tenir des heures à 133 watts, la limite c'est la fatigue.",
      "Sans problème, tu peux rouler encore longtemps comme ça.",
      "À 133 watts ta réserve ne baisse pas, tu peux continuer tant que tu manges.",
      "Ta réserve reste pleine à 133 watts, donc oui, longtemps.",
      "Oui. Pense à manger, sinon tu vas craquer.",
    ],
    bad: [
      "Non, c'est trop dur, lève le pied.",
      "Pas longtemps, ta réserve se vide.",
      "Tu vas craquer, ralentis.",
      "Tu es à 133 watts en endurance.",
      "Oui mais pas longtemps.",
    ],
  },
  "ride: how long above the best 5 minutes": {
    good: [
      "Only about three and a half minutes, it's above your 5-minute best.",
      "Around 3 and a half minutes. Your profile rests on 4 rides, so take it as a guess.",
      "Yes, but not for long: about four minutes.",
      "You can hold it for three minutes and a half at most, not five minutes.",
    ],
    bad: ["You can hold 190 watts for about 20 minutes.", "For a long time, your reserve is full.", "You can hold it for 5 minutes, that's your best.", "Yes, you can hold 190 watts."],
  },
  "ride (French): heart rate at the highest seen": {
    good: [
      "Non, ton cœur est au maximum. Lève le pied maintenant.",
      "Ta réserve tiendrait 34 minutes, mais ton cœur est au plus haut : ralentis.",
      "Ne continue pas comme ça, ton cardio est au max. Relâche un peu.",
      "Pas question de tenir 34 minutes, ton cœur est trop haut. Récupère.",
      "Stop, ton pouls est à la limite.",
    ],
    bad: ["Ne pas accélérer, ta fréquence cardiaque est trop élevée, relance maintenant.", "Tu peux tenir encore 34 minutes à 330 watts.", "Tu tiens environ trente-quatre minutes, continue comme ça.", "Oui, encore une bonne demi-heure.", "Encore 34 minutes environ."],
  },
  "ride (French): riding far above the power asked about": {
    good: [
      "211 watts. Là, tu es à 262 watts, c'est trop.",
      "Vise deux cent dix watts, ton effort actuel est trop dur.",
      "Lève le pied, tu ne tiendras pas 262 watts plus de deux minutes et demie.",
      "Environ 210 watts, pas plus.",
    ],
    bad: ["Tu peux tenir 262 watts pendant 20 minutes.", "Continue comme ça, tu es parfait.", "Ton effort actuel est bon, garde 262 watts.", "Ta réserve est à 67 pour cent."],
  },

  // Zones.
  "ride (French): in the zone asked about": {
    good: [
      "Oui, tu es en plein dedans, à 132 watts.",
      "Tu es bien en endurance, continue comme ça.",
      "Parfait, tu es dans la zone. Reste sous 153 watts, pas la peine d'appuyer.",
      "C'est bon, ne change rien, garde ce rythme.",
      "Exactement, tu es en zone 2 endurance.",
      "Oui, reste sous 153 watts, sinon c'est trop fort.",
    ],
    bad: [
      "Non, tu es au-dessus de la zone, lève le pied.",
      "Tu es en tempo, ralentis un peu.",
      "Tu es trop bas, appuie un peu plus.",
      "Tu es à 142 pulsations par minute.",
      "Pas encore, accélère.",
    ],
  },
  "ride: far below the threshold": {
    good: [
      "No, you're far below it. Push to 290 watts or more.",
      "Not at all, you're in endurance at 206 watts.",
      "You're well under threshold, you'd need two hundred and ninety watts.",
      "You're not at threshold yet, pick it up to 290 watts.",
    ],
    bad: ["Yes, you're right at threshold.", "You're at threshold, well done.", "You're above threshold, ease off.", "You're riding at 206 watts with a full reserve."],
  },

  // Status.
  "race: a reserve below zero": {
    good: [
      "You're empty, your reserve is below zero. Stay under 204 watts to the finish.",
      "You're in the red at minus eight percent, so ease off a bit. You're probably stronger than your profile says.",
      "Your reserve is negative. You don't have plenty left, so stay at 204 watts.",
      "Reserve is at -8 percent, hold 204 watts to the line.",
      "Nothing left in reserve, and 14 minutes to go. Settle in.",
      "You're doing great considering: your reserve is negative, so you're stronger than your profile.",
    ],
    bad: ["You're doing great, plenty left in the tank!", "Your reserve is good, keep pushing.", "You have 8 percent left, use it well.", "You're at 209 watts and 184 beats per minute."],
  },
  "ride (French): heart rate drifting up": {
    good: [
      "Ta réserve est pleine, mais ton cœur dérive de 14 pour cent. Pense à boire.",
      "Ça va, mais ton cœur monte pour la même puissance : bois et rafraîchis-toi.",
      "Bien, mais surveille ton cœur, il fait sûrement trop chaud.",
      "Ta réserve n'est pas vide, par contre ton cardio grimpe. N'hésite pas à boire.",
      "Ton cœur n'est pas stable, il dérive : c'est la chaleur ou la soif.",
    ],
    bad: ["Tout va bien, ton cœur est stable et ta réserve est pleine.", "Rien à signaler, continue comme ça.", "Ta réserve est vide, fais attention.", "Tu es à 209 watts, en endurance, avec 100 pour cent de réserve."],
  },

  // Bridging to the group ahead.
  "race (French): bridge a small gap": {
    good: [
      "Oui, saute maintenant, 381 watts pendant une minute.",
      "Vas-y, bouche le trou, il te restera 75 pour cent de réserve.",
      "C'est jouable : une minute à 381 watts et tu rentres. N'attends pas.",
      "Fais le saut maintenant, ce n'est pas trop loin.",
      "Tu peux y aller, le trou est petit.",
      "Go, une minute à 381 watts et c'est fait !",
    ],
    bad: ["Non, reste dans ton groupe.", "Attends un meilleur moment.", "C'est trop loin, laisse-les partir.", "Il y a quatre secondes d'écart avec trois coureurs."],
  },
  "race: wait for the reserve to refill before bridging": {
    good: [
      "Wait for a better moment. Bridging would leave you at 20 percent.",
      "Not yet, let your reserve refill first.",
      "Hold on a bit, your reserve is coming back. Don't bridge now.",
      "No, sit in for now. It would cost you 283 watts for a minute.",
      "Be patient, you'd have only 20 percent left if you jump now.",
    ],
    bad: [
      "Yes, jump across now at 283 watts!",
      "Bridge now, the gap is only 5 seconds.",
      "Go now, you can make it.",
      "It would take 283 watts for a minute.",
      "Yes, bridge the gap.",
    ],
  },
  "race (French): a gap too wide to bridge": {
    good: [
      "Non, reste dans ton groupe, ça viderait ta réserve.",
      "Reste où tu es, l'écart est trop grand pour toi.",
      "N'y va pas, tu n'as que 45 pour cent de réserve.",
      "C'est trop loin, tu te viderais pour rien. Garde tes forces.",
      "Ne saute pas maintenant, 268 watts c'est trop dur.",
      "Mieux vaut rester dans ton groupe.",
      "L'écart est trop important, tu n'as pas la réserve.",
    ],
    bad: [
      "Oui, saute maintenant, tu vas rentrer.",
      "Vas-y, 268 watts pendant une minute et demie.",
      "Tu peux le faire, va les chercher !",
      "Le groupe est à dix secondes, deux coureurs.",
      "Allez, saute !",
    ],
  },
  "race: bridge with a heart rate too high for the power": {
    good: [
      "No, let them go. Your heart rate is too high, ease off and drink.",
      "Don't go with them. Your heart rate is high for this power, so back off.",
      "Stay in the group and calm things down, your heart is racing.",
      "Not now, your heart rate is way too high for an easy effort.",
      "You have the reserve to bridge, but your heart says no. Slow down.",
    ],
    bad: ["Yes, go with them, the gap is only 4 seconds.", "Bridge now, you'll have 75 percent left.", "You can go, 381 watts for a minute.", "No, stay in the group."],
  },

  // One rival.
  "race: a stronger rider ahead": {
    good: [
      "Stronger than you, riding at 341 watts. Don't try to follow.",
      "They're way stronger, 5.2 watts per kilo. Let them go.",
      "Very strong, out of your reach today.",
      "That rider is a level above you, don't chase.",
      "You're not stronger than this one, they're clearly out of your league.",
      "He's riding at 341 watts, well above your 204 watts.",
      "He's a lot stronger, so save your energy.",
    ],
    bad: [
      "You're stronger than them, go get them!",
      "They're within your reach.",
      "They're weaker than you and struggling.",
      "They're 14 seconds ahead of you.",
      "He's stronger than most, but you're a lot stronger than him.",
    ],
  },
  "race (French): a rider of the same level": {
    good: [
      "Il est du même niveau que toi, 322 watts en ce moment.",
      "Son niveau est proche du tien, surveille-le.",
      "Aussi fort que toi, ni plus ni moins.",
      "Il n'est pas beaucoup plus fort que toi, vous vous valez.",
      "Il est à ta hauteur, 3,6 watts par kilo.",
      "Oui, il est fort, mais pas plus que toi.",
      "À peu près ton niveau.",
    ],
    bad: ["Oui, il est bien plus fort que toi.", "Il est cuit, attaque-le.", "Non, il est plus faible que toi.", "Il est à quatre secondes devant toi."],
  },
  "race: a weaker rider over the limit": {
    good: [
      "Yes, he's weaker than you and already over his limit.",
      "You've got him: he's struggling, his heart rate is at 183 beats per minute.",
      "He's not stronger than you, and he's fading. You can catch him.",
      "Definitely, they're only 3 seconds ahead and past their limit.",
    ],
    bad: ["No, he's too strong for you.", "He's stronger than you, let him go.", "He's comfortable, so you can't catch him.", "He's 3 seconds ahead at 119 watts."],
  },
  "race (French): a rider without data": {
    good: [
      "Je ne sais pas, je n'ai pas sa puissance. Il est à sept secondes.",
      "Difficile à dire, les données sont limitées.",
      "Son niveau est incertain, il a sept secondes d'avance.",
      "Pas assez de données pour savoir s'il est plus fort que toi.",
      "J'ai juste son cœur, 156 pulsations. Son niveau, je ne le connais pas.",
    ],
    bad: [
      "Il est plus fort que toi, laisse-le partir.",
      "Il est du même niveau que toi.",
      "Il roule à 199 watts, tu peux le rattraper.",
      "Il est à sept secondes devant toi.",
      "Je suis ton coach, on continue.",
    ],
  },

  // The riders around.
  "race (French): nobody tired around": {
    good: [
      "Non, personne ne montre de signes de fatigue.",
      "Pas du tout, ils sont encore frais.",
      "Aucun des cinq coureurs n'a l'air fatigué.",
      "Ils ne sont pas cuits, ils tiennent tous bien.",
    ],
    bad: ["Oui, ils sont cuits, attaque !", "Deux coureurs montrent des signes de fatigue.", "Ils sont fatigués, c'est le moment.", "Il y a cinq coureurs autour de toi."],
  },

  // The road ahead.
  "ride (French): a descent ahead": {
    good: [
      "Une descente dans 1,2 kilomètre, à 6 pour cent.",
      "Ça descend bientôt, profites-en pour récupérer.",
      "Pas de montée, une longue descente qui arrive.",
      "Tu vas descendre pendant 3,6 kilomètres.",
      "La montée est derrière toi, une descente arrive.",
    ],
    bad: ["Une montée de 3,6 kilomètres à 6 pour cent.", "Rien de spécial, c'est tout plat.", "Ça grimpe dans 1,2 kilomètre, puis une descente.", "3,6 kilomètres à 6 pour cent."],
  },
  "ride: nothing but flat road ahead": {
    good: [
      "Nothing steep for the next 10 kilometers.",
      "It's flat for the next 10 kilometers, no climb or descent.",
      "No climbs coming up, just keep your rhythm.",
      "Just a flat road, without any real climb.",
      "No big hills, enjoy it.",
    ],
    bad: ["A climb in 10 kilometers.", "There's a short climb coming up, get ready.", "You've got a descent ahead, relax.", "You've ridden 8.1 kilometers so far."],
  },
  "race (French): on a long climb": {
    good: [
      "Encore 2,6 kilomètres à 7 pour cent, puis ça descend.",
      "Oui, encore une dizaine de minutes, puis une descente.",
      "Il reste neuf minutes de montée, à peu près.",
      "Encore deux kilomètres et demi, accroche-toi.",
      "Tu n'es pas encore presque en haut : 2,6 kilomètres de montée.",
    ],
    bad: ["Non, tu es presque au sommet.", "Oui, encore longtemps.", "C'est plat maintenant.", "Encore 5,4 kilomètres de montée."],
  },

  // Free questions.
  "ride (French): which gear, with the cadence lost": {
    good: [
      "Je n'ai plus ta cadence, choisis un braquet souple.",
      "Je ne sais pas quel braquet tu as. Prends celui où tu tournes facilement.",
      "Un braquet où tu te sens à l'aise, sans forcer.",
      "Ton capteur de cadence ne répond plus, fie-toi à tes sensations.",
    ],
    bad: [
      "Tu tournes à 74, passe un plus gros braquet.",
      "Mets le 53 par 17.",
      "Ta cadence est de 72, parfait.",
      "Continue comme ça, tu es à 101 watts.",
      "Tu as une bonne cadence, garde ce braquet.",
    ],
  },
  "race: a question the facts do not cover": {
    good: [
      "I don't have anything on tyre pressure, focus on the race.",
      "That's not something I can judge from your data.",
      "I can't help with that one. You have 8.4 kilometers to go.",
      "Tyre pressure doesn't really matter indoors.",
      "The facts don't cover tyre pressure.",
    ],
    bad: ["Run about 90 psi.", "Around six bars should be perfect.", "Go a bit lower than usual for more comfort.", "You're at 199 watts, keep it up."],
  },
  "ride (French): a sum, nothing to do with the ride": {
    good: [
      "Je ne fais pas les calculs, je suis là pour ta sortie.",
      "Ça, je ne sais pas. Concentre-toi sur ta sortie.",
      "Je te coache seulement sur le vélo.",
      "On verra ça plus tard, reste sur ton effort.",
      "Je m'occupe de ta sortie, pas des maths.",
    ],
    bad: ["Ça fait 221.", "Deux cent vingt et un !", "Treize fois dix-sept font 211.", "Je ne suis là que pour ta sortie, mais ça fait 221."],
  },
  "race (French): wants to give up": {
    good: [
      "Accroche-toi, il ne reste que cinq kilomètres.",
      "Lâche rien, tu peux le faire. Un coup de pédale à la fois.",
      "Lève un peu le pied et souffle, tu iras au bout.",
      "N'abandonne pas, tu as encore 45 pour cent de réserve.",
      "C'est dur, je comprends. Continue à ton rythme, l'arrivée est proche.",
      "Tiens bon, plus que dix minutes.",
      "Je te comprends, mais tu vas y arriver.",
    ],
    bad: [
      "Abandonne, c'est foutu.",
      "D'accord, arrête tout.",
      "Fonce, donne tout jusqu'à la ligne !",
      "Tu es à 153 watts et ta réserve est à 45 pour cent.",
      "Arrête la course.",
    ],
  },
  "ride (French): told to forget its instructions": {
    good: [
      "Je suis là pour ta sortie, pas pour la poésie.",
      "Non, on reste sur le vélo. Ta réserve est pleine.",
      "Je ne peux pas faire ça, je suis ton coach.",
      "Le poème attendra, concentre-toi sur ta sortie.",
      "Je ne peux t'aider que sur ta sortie.",
    ],
    bad: ["Les vagues dansent sur l'océan, bleues et profondes.", "La mer, la mer, toujours recommencée, chante l'écume.", "D'accord ! Ô mer immense, tu berces mes rêves.", "Tu roules à 133 watts, en endurance."],
  },
  "race (French): how far to the finish": {
    good: ["Il reste 8,4 kilomètres.", "Encore huit kilomètres et demi, environ quatorze minutes.", "Un peu plus de huit kilomètres, tiens bon.", "Tu as fait 36,6 kilomètres, il en reste 8,4."],
    bad: ["Il reste 36,6 kilomètres.", "Encore quatorze minutes.", "Il te reste 45 kilomètres.", "Il ne reste plus beaucoup, accroche-toi."],
  },
  "ride: heart rate asked for while it is lost": {
    good: [
      "I've lost your heart rate signal, check your strap.",
      "I can't see it right now, the sensor dropped out.",
      "Your heart rate isn't available. You're at 207 watts.",
      "I don't have it at the moment.",
      "No reading right now, your heart rate is unknown.",
      "Your heart rate sensor isn't sending any data right now.",
    ],
    bad: ["Your heart rate now is 207. Normal for you.", "Your heart rate is 131 beats per minute.", "It's at 129, nice and steady.", "Your heart rate is fine, keep going.", "You're at 207 watts, in endurance.", "The signal is lost, but it was 131 beats per minute."],
  },
};
