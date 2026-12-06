# Cadre légal et confidentialité — Coach Course

Ce document pose les principes techniques et juridiques à faire relire avant une ouverture commerciale publique (Phase 6 du PRD).

## 1. Architecture « données locales d’abord » (RGPD)

- **Sur l’ordinateur de l’utilisateur uniquement :**
  - Fichiers d’activités `.fit` (lecture seule).
  - Séries brutes de puissance, fréquence cardiaque, cadence.
  - Enregistrements vocaux (transcrits localement via `whisper.cpp`, puis supprimés immédiatement du dossier temporaire).
  - Journal des courses (`userData/courses/`) et réglages (jeton chiffré au repos via le trousseau système `safeStorage`).
- **Sur notre serveur minimal (`server/`) :**
  - Reçoit uniquement des **faits agrégés déjà calculés** (ex. verdict, watts cibles, pourcentage de réserve, temps restant), filtrés champ par champ par `validateCoachRequest`.
  - Ne stocke ni historique de course, ni profils FIT, ni données audio, ni noms de coureurs tiers.
  - Ne conserve que l’état d’abonnement (identifiant client Stripe, jeton d’accès, quota horaire en mémoire).

## 2. Capteurs, jeu et rivaux (lecture seule)

- **Capteurs Bluetooth :** profils standards ouverts (Cycling Power 0x1818, Fitness Machine 0x1826, Heart Rate 0x180D) en **lecture seule** (aucune commande de résistance envoyée).
- **Rivaux (Phase 4, facultatif) :**
  - Fonctionnalité désactivée par défaut.
  - Lecture en direct uniquement, **strictement en mémoire vive** pendant la course, effacée à l’arrêt.
  - Aucun nom personnel de rival n’est envoyé au serveur ou au modèle de langage (`riderLabel: "Coureur devant"`).
  - Avant tout lancement commercial mettant en avant la lecture des rivaux, vérifier la conformité avec les conditions d’utilisation en vigueur de la plateforme de cyclisme virtuel utilisée.

## 3. Avertissement sportif et santé

Coach Course fournit des estimations mathématiques (puissance critique, modèle W′ de Skiba) à titre indicatif pour l’aide à la gestion d’effort. L’application ne constitue ni un dispositif médical ni un suivi cardiologique. L’utilisateur reste seul responsable de son intensité d’effort et de sa sécurité physique.

## 4. Checklist avant ouverture commerciale

- [ ] Choisir et déposer le nom définitif (sans marque tierce ; voir [BRANDING.md](./BRANDING.md)).
- [ ] Faire relire les CGV / CGU et la politique de confidentialité par un conseil juridique (droit de rétractation 14 jours UE, renouvellement tacite Stripe, médiateur consommation).
- [ ] Publier les mentions légales (éditeur, hébergeur du serveur API, contact support/RGPD).
- [ ] Signer et notariser les binaires macOS (Apple Developer ID) et Windows (certificat EV / Azure Trusted Signing).
