# Design system de Coach Course

Les couleurs, la typographie et les jetons shadcn/ui sont définis dans `app/renderer/src/styles/tokens.css`. Le fichier `app/renderer/src/styles/interface.css` règle la composition des écrans et leurs adaptations à la largeur de la fenêtre.

## Direction

L’application associe des surfaces blanches à la palette Forest Glow. Les titres et les chiffres en Barlow Condensed évoquent un compteur de vélo. Barlow est utilisé pour les textes et les commandes.

## Couleurs

| Couleur | Valeur | Usage |
| --- | --- | --- |
| Vert forêt | `#0B2D1B` | Texte et actions principales |
| Vert mousse | `#4E7A4A` | Graphiques, focus et accent du verdict « oui » |
| Ocre | `#D9A652` | Réserve W′ et accent du verdict « partiel » |
| Crème | `#EEF1D6` | Survol des commandes et texte sur le vert forêt |
| Rouge brique | `#963726` | Erreurs et verdict « non » |

Chaque verdict est affiché en toutes lettres. Les mesures manquantes et l’état des capteurs sont indiqués par un texte.

## Composants et mise en page

Les composants shadcn/ui sont intégrés dans `app/renderer/src/components/ui`. Leur configuration est dans `components.json`. Les modes de course utilisent Tabs, les formulaires Field et Input Group, la liste des capteurs Item et le journal Table. Collapsible déplie les mesures secondaires et le calcul des conseils.

| Écran | Composition |
| --- | --- |
| Première installation | Dossier des sorties au premier plan, capteurs et serveur facultatifs à côté. |
| Départ | Mode, capteurs, distance et départ regroupés dans un formulaire. Le profil résumé occupe la seule carte de l’écran. |
| Profil | Puissance critique et réserve W′, meilleurs efforts, explication des repères. |
| En course | Verdict au premier plan dans une fenêtre flottante. Puissance, réserve et raccourcis restent visibles. |
| Bilan et journal | Conseils, avis et mesures consultables après la course. |
| Réglages | Profil, capteurs et serveur, avec accès au diagnostic. |

Sous 720 px, les sections s’empilent. Sous 520 px, la navigation se place sous le nom de l’application. La fenêtre flottante utilise une composition spécifique dès 300 px de large.

## Provenance

Les composants de structure et de formulaire sont adaptés du registre shadcn/ui. [Catalogue shadcn/ui](https://ui.shadcn.com/docs/components)

Les verdicts du bilan et les chargements ponctuels utilisent le code du registre AffectUI, sous licence MIT. [Badge](https://www.affectui.com/components/badge) · [Spinner](https://www.affectui.com/components/spinner)

Le contrôle visuel s’appuie sur les états vide, chargement, erreur et débordement de ThinkUI, ainsi que sur les principes de hiérarchie et d’alignement de Taste Skill. [ThinkUI Anti-Slop](https://github.com/Dionisselami/thinkui/tree/main/skills/thinkui-anti-slop) · [Taste Skill](https://github.com/Leonxlnx/taste-skill)

Les onglets de préparation et les indicateurs actualisés en course répondent immédiatement aux entrées et aux mesures. [Emil Design Engineering](https://github.com/emilkowalski/skills/tree/main/skills/emil-design-eng)
