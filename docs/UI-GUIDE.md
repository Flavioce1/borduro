# Guide UI/UX : éviter le design générique d'IA

## Principe
Décider avant de dessiner : le contenu réel de chaque écran, une seule priorité par écran, l'échelle typographique, le système d'espacement et de rayons. Ensuite seulement, générer l'interface.

## Bibliothèques recommandées
Une seule interface web en TypeScript, empaquetée dans Electron (Mac et Windows identiques).
- Composants sans style imposé (accessibles, on garde la main sur le look) : Radix Primitives, React Aria (Adobe), Base UI, Ark UI, Headless UI.
- shadcn/ui : composants copiés dans le dépôt (donc modifiables), construits sur Radix ou Base UI avec Tailwind. À utiliser comme base de code, pas comme look final : les réglages par défaut sont le style que tout le monde reconnaît.
- Choix de départ proposé : React + Vite + Tailwind + Radix Primitives, avec nos propres tokens.

## Signes de "AI slop" à bannir
- Violet ou indigo par défaut, dégradés violet vers bleu.
- Inter comme police d'affichage, ou toute police choisie sans raison.
- Cartes arrondies partout (rounded-2xl), ombres douces, bordures fines identiques.
- Grosses icônes dans un rond au-dessus de chaque titre.
- Mode sombre avec néons et lueurs comme béquille.
- Style éditorial crème et serif en pilote automatique.
- Textes génériques : "John Doe", "Lorem ipsum", "Boostez votre performance".
- Trois colonnes de fonctionnalités avec une icône chacune.

## Ce qu'on fait à la place
- Une direction visuelle assumée, liée à l'usage : lecture en un coup d’œil, en plein effort, dans une petite fenêtre.
- Écran "en course" : un chiffre dominant (verdict), un second niveau (réserve W', puissance), le reste caché. Gros contrastes, zéro décoration.
- Vraies données et vrais textes en français dans toutes les maquettes (ex. "Attaque possible 160 s à 300 W", pas de texte factice).
- Une police choisie pour ses chiffres (chiffres tabulaires, lisibles à distance), pas un défaut.
- Couleur de signal réservée au sens : vert tenable, ambre partiel, rouge non. Rien d'autre n'utilise ces couleurs.
- Accessibilité : contraste fort, cibles larges, navigation clavier, pas d'information portée par la couleur seule.
- Windows compatible : pas de contrôles natifs macOS.

## Honnêteté sur les maquettes actuelles (docs/mockups)
Elles servent à valider la structure des écrans. Elles utilisent Inter, un thème sombre standard (fond #0F1115, accent bleu #5B9DFF) et des panneaux génériques : ce sont des défauts à remplacer. L’application utilise le thème clair décrit dans [le design system](DESIGN-SYSTEM.md).

## Sources
- https://github.com/Laith0003/ux-skill/wiki/Anti-AI-slop-ban-list
- https://uxdesign.cc/how-to-de-slopify-your-designs-4c40c57c1dc9
- https://world.hey.com/kostac/spot-the-slop-a-ui-designer-s-guide-to-fixing-ai-defaults-4c448c9c
- https://www.mintlify.com/pbakaus/impeccable/concepts/anti-patterns
- https://blog.logrocket.com/headless-ui-alternatives-radix-primitives-react-aria-ark-ui
- https://builder.io/blog/react-component-libraries-2026
- https://www.untitledui.com/blog/shadcn-alternatives
