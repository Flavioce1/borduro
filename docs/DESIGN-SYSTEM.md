# Design system : « Compteur de bord »

Source des valeurs : `app/renderer/src/styles/tokens.css`. Ce document explique les choix.

## Direction
L'application se lit comme un compteur de vélo ou un panneau de chronométrage : en un coup d'œil,
en plein effort, dans une pièce sombre, dans une petite fenêtre posée à côté du jeu.
Donc : des chiffres énormes, des étiquettes courtes en capitales, des filets fins pour séparer,
aucune carte, aucune ombre, aucune décoration.

## Couleurs
| Jeton | Valeur | Usage | Contraste sur le fond |
| --- | --- | --- | --- |
| ground | #121211 | fond (graphite chaud, pas bleu-noir) | |
| band | #1C1C1A | bande légèrement relevée (zone active, liste) | |
| rule | #34332F | filets de séparation | |
| ink | #F2EFE6 | texte principal, chiffres | 16,3:1 |
| ink-2 | #A8A59B | texte secondaire, étiquettes | 7,6:1 |
| ink-3 | #85827A | texte tertiaire (horodatage, aide) | 4,9:1 |
| go | #2BD46F | verdict « tenable » uniquement | 9,6:1 |
| partial | #F6B21B | verdict « partiel » uniquement | 10,1:1 |
| no | #FF5A47 | verdict « non » uniquement | 6,1:1 |

Règle : vert, ambre et rouge sont réservés au verdict. Un capteur perdu ou une valeur aberrante
s'affiche en texte (« perdu depuis 6 s »), jamais avec ces couleurs. Le verdict est toujours écrit
en toutes lettres (OUI, PARTIEL, NON) : l'information ne passe jamais par la couleur seule.
Les boutons principaux sont en encre inversée (fond clair, texte foncé) : pas de couleur d'accent.

## Typographie
- **Barlow Condensed** pour les chiffres et les étiquettes : dessinée d'après la signalisation
  routière californienne, donc faite pour être lue de loin ; la version condensée fait tenir
  « 1 245 W » dans une petite fenêtre. Chiffres tabulaires vérifiés (tous à 475 unités de large
  avec `tnum`) : un chiffre qui change ne fait pas sauter la ligne.
- **Barlow** pour les phrases (réponse du coach, aide).
- Polices livrées avec l'application (paquets @fontsource), aucun appel à Google Fonts.
- Échelle : 12 (étiquette) / 15 (texte) / 18 (réponse) / 28 / 44 / 72 (chiffres) / 112 (verdict).

## Espacements et formes
- Multiples de 4 px : 4, 8, 12, 16, 24, 32, 48.
- Angles droits ; 2 px uniquement pour les champs et boutons. Pas d'ombre, pas de flou, pas de lueur.
- Séparation par filets de 1 px et par l'espace, pas par des cartes.

## Interdits (rappel de UI-GUIDE.md)
Inter, violet ou indigo, dégradés, `rounded-2xl`, ombres douces, icônes dans un rond,
néons, textes factices. Toujours de vraies données en français.

## Parcours utilisateur
Chaque écran a une seule priorité.

| Écran | Priorité | Ce qu'on a simplifié |
| --- | --- | --- |
| Première installation | Trouver tes sorties Zwift | 3 étapes numérotées, état « Prêt / À faire / Facultatif » ; seule la première est obligatoire |
| Avant la course | Arriver au départ en 3 gestes | Capteurs retenus (un clic, plus de liste), distances récentes en un clic, profil réduit à une ligne, rejeu rangé en bas |
| En course | Lire le verdict d'un coup d'œil | Raccourcis globaux (⌘ ⇧ A / ⌘ ⇧ E, Ctrl Maj sur Windows) qui marchent pendant que Zwift a le clavier ; deux gros boutons ; un verdict de plus d'une minute perd sa couleur et invite à redemander |
| Après la course | Juger chaque conseil | « Utile / Pas utile » par conseil, total affiché ; journal enregistré sur l'ordinateur (critère du PRD : 4 utiles sur 5) |
| Réglages | Tout ce qui ne sert pas à chaque course | Dossier, marge, écart d'attaque, capteurs retenus (« Oublier »), diagnostic, serveur |
