/**
 * What the coach says in a race, with the words the rider must hear, written by hand: comparing the voice with the
 * app's own rewriting would hide a unit or a number that is rewritten wrong.
 * `text` is the text on screen: the templates of the code (instant answers, alerts) and answers written by a model.
 */
import type { Language } from "../../src/coach/language";

export interface Line {
  id: string;
  language: Language;
  text: string;
  heard: string;
}

const lines = (language: Language, prefix: string, list: [text: string, heard: string][]): Line[] =>
  list.map(([text, heard], i) => ({ id: `${language}-${prefix}-${String(i + 1).padStart(2, "0")}`, language, text, heard }));

export const LINES: Line[] = [
  ...lines("fr", "code", [
    ["Oui : tu peux tenir 340 W pendant 2 min 30 s.", "oui tu peux tenir trois cent quarante watts pendant deux minutes trente"],
    ["Limite : 385 W pendant 1 min 1 s maximum.", "limite trois cent quatre-vingt-cinq watts pendant une minute une seconde maximum"],
    ["Non : 420 W pendant 5 min, c’est trop (296 W max jusqu’à l’arrivée).", "non quatre cent vingt watts pendant cinq minutes c'est trop deux cent quatre-vingt-seize watts maximum jusqu'à l'arrivée"],
    ["Non : reste sous 271 W jusqu’à l’arrivée.", "non reste sous deux cent soixante et onze watts jusqu'à l'arrivée"],
    ["Réserve à 62 %. 283 W max jusqu’à l’arrivée.", "réserve à soixante-deux pour cent deux cent quatre-vingt-trois watts maximum jusqu'à l'arrivée"],
    ["Oui : jusqu’à 310 W sur 10 min, tu es à 281 W.", "oui jusqu'à trois cent dix watts sur dix minutes tu es à deux cent quatre-vingt-un watts"],
    ["Oui : fais la jonction à 390 W pendant 45 s (8 s d’écart), il te restera 41 % de réserve.", "oui fais la jonction à trois cent quatre-vingt-dix watts pendant quarante-cinq secondes huit secondes d'écart il te restera quarante et un pour cent de réserve"],
    ["À ta portée (+12 s · 260 W, 3,4 W/kg, 171 bpm, cat. B).", "à ta portée douze secondes devant deux cent soixante watts trois virgule quatre watts par kilo cent soixante et onze pulsations catégorie b"],
    ["6 coureurs proches · 250 W de moyenne · le plus fort à 4,1 W/kg (cat. A) · 2 dans le rouge.", "six coureurs proches deux cent cinquante watts de moyenne le plus fort à quatre virgule un watts par kilo catégorie a deux dans le rouge"],
    ["Tu es en zone 4 (seuil), à 265 W.", "tu es en zone quatre seuil à deux cent soixante-cinq watts"],
    ["Montée dans 2,1 km : 1,4 km à 4,2 %, environ 4 min 10 s.", "montée dans deux virgule un kilomètres un virgule quatre kilomètre à quatre virgule deux pour cent environ quatre minutes dix secondes"],
    ["Réserve sous 25 %. Reste sous 268 W jusqu’à l’arrivée.", "réserve sous vingt-cinq pour cent reste sous deux cent soixante-huit watts jusqu'à l'arrivée"],
    ["Plus que 2 km : tu peux tenir 312 W jusqu’à la ligne.", "plus que deux kilomètres tu peux tenir trois cent douze watts jusqu'à la ligne"],
    ["Montée dans 500 m : 850 m à 6,5 %. Tu peux tenir 298 W jusqu’en haut.", "montée dans cinq cents mètres huit cent cinquante mètres à six virgule cinq pour cent tu peux tenir deux cent quatre-vingt-dix-huit watts jusqu'en haut"],
    ["Signal de puissance perdu : les chiffres sont en pause.", "signal de puissance perdu les chiffres sont en pause"],
    ["Cardio trop haut pour ces watts, lève le pied et bois.", "cardio trop haut pour ces watts lève le pied et bois"],
  ]),
  ...lines("fr", "model", [
    ["Oui, vas-y maintenant, il te reste 80 % de réserve. Tiens 340 watts pendant deux minutes, puis reprends ta place dans les roues.", "oui vas-y maintenant il te reste quatre-vingts pour cent de réserve tiens trois cent quarante watts pendant deux minutes puis reprends ta place dans les roues"],
    ["Pas maintenant : tes jambes sont encore lourdes. Attends le sommet, il est à 600 mètres, et relance dans la descente.", "pas maintenant tes jambes sont encore lourdes attends le sommet il est à six cents mètres et relance dans la descente"],
    ["Tu tiens le bon rythme, reste à 255 watts. La bosse arrive dans un kilomètre et demi, garde-en sous la pédale.", "tu tiens le bon rythme reste à deux cent cinquante-cinq watts la bosse arrive dans un kilomètre et demi garde-en sous la pédale"],
    ["Bouche le trou tout de suite, ils n'ont que six secondes d'avance. Ensuite, récupère dans les roues.", "bouche le trou tout de suite ils n'ont que six secondes d'avance ensuite récupère dans les roues"],
    ["Ton cœur est monté à 178 pulsations, c'est haut pour toi. Lève le pied une minute et bois un coup.", "ton coeur est monté à cent soixante-dix-huit pulsations c'est haut pour toi lève le pied une minute et bois un coup"],
    ["Ta W′ est à 35 %, évite les à-coups. Vise 90 tr/min et 240 W.", "ta réserve est à trente-cinq pour cent évite les à-coups vise quatre-vingt-dix tours par minute et deux cent quarante watts"],
  ]),
  ...lines("en", "code", [
    ["Yes: you can hold 340 W for 2 min 30 s.", "yes you can hold three hundred forty watts for two minutes thirty"],
    ["Partly: 385 W for 1 min 1 s at most.", "partly three hundred eighty-five watts for one minute one second at most"],
    ["No: 420 W for 5 min is too much (296 W max to the finish).", "no four hundred twenty watts for five minutes is too much two hundred ninety-six watts maximum to the finish"],
    ["No: stay under 271 W to the finish.", "no stay under two hundred seventy-one watts to the finish"],
    ["Reserve 62%. 283 W max to the finish.", "reserve sixty-two percent two hundred eighty-three watts maximum to the finish"],
    ["Yes: up to 310 W for 10 min, you're at 281 W.", "yes up to three hundred ten watts for ten minutes you're at two hundred eighty-one watts"],
    ["Yes: bridge at 390 W for 45 s (a gap of 8 s), you'll keep 41% reserve.", "yes bridge at three hundred ninety watts for forty-five seconds a gap of eight seconds you'll keep forty-one percent reserve"],
    ["Within your reach (+12 s · 260 W, 3.4 W/kg, 171 bpm, cat. B).", "within your reach twelve seconds ahead two hundred sixty watts three point four watts per kilo one hundred seventy-one beats per minute category b"],
    ["6 riders around · pace 250 W · strongest at 4.1 W/kg (A) · 2 in the red.", "six riders around pace two hundred fifty watts strongest at four point one watts per kilo a two in the red"],
    ["Zone 4 (threshold) at 265 W.", "zone four threshold at two hundred sixty-five watts"],
    ["Climb in 2.1 km: 1.4 km at 4.2%, about 4 min 10 s.", "climb in two point one kilometers one point four kilometers at four point two percent about four minutes ten seconds"],
    ["Reserve under 25%. Stay under 268 W to the finish.", "reserve under twenty-five percent stay under two hundred sixty-eight watts to the finish"],
    ["2 km to go: you can hold 312 W to the line.", "two kilometers to go you can hold three hundred twelve watts to the line"],
    ["Climb in 500 m: 850 m at 6.5%. You can hold 298 W to the top.", "climb in five hundred meters eight hundred fifty meters at six point five percent you can hold two hundred ninety-eight watts to the top"],
    ["Power signal lost: the numbers are paused.", "power signal lost the numbers are paused"],
    ["Heart rate too high for this power, ease off and drink.", "heart rate too high for this power ease off and drink"],
  ]),
  ...lines("en", "model", [
    ["Yes, go now, you've still got 80% in the tank. Hold 340 watts for two minutes, then sit back in the wheels.", "yes go now you've still got eighty percent in the tank hold three hundred forty watts for two minutes then sit back in the wheels"],
    ["Not yet: your legs are still heavy. Wait for the top, it's 600 meters away, then go again on the descent.", "not yet your legs are still heavy wait for the top it's six hundred meters away then go again on the descent"],
    ["You're riding the right pace, stay at 255 watts. The hill comes in a mile and a half, so save something for it.", "you're riding the right pace stay at two hundred fifty-five watts the hill comes in a mile and a half so save something for it"],
    ["Close the gap right now, they're only six seconds up the road. Then recover in the wheels.", "close the gap right now they're only six seconds up the road then recover in the wheels"],
    ["Your heart rate has climbed to 178, that's high for you. Ease off for a minute and take a drink.", "your heart rate has climbed to one hundred seventy-eight that's high for you ease off for a minute and take a drink"],
    ["Your W′ is at 35%, so no sudden efforts. Aim for 90 rpm and 240 W.", "your reserve is at thirty-five percent so no sudden efforts aim for ninety revolutions per minute and two hundred forty watts"],
  ]),
];
