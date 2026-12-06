# Cadre légal et confidentialité — Coach Course

Ce document pose les principes de protection des données et les limites d’usage de Borduro, projet open source non commercial.

## 1. Architecture « données locales d’abord » (RGPD)

- **Sur l’ordinateur de l’utilisateur uniquement :**
  - Fichiers d’activités `.fit` (lecture seule).
  - Séries brutes de puissance, fréquence cardiaque, cadence.
  - Enregistrements vocaux (transcrits localement via `whisper.cpp`, puis supprimés immédiatement du dossier temporaire).
  - Journal des courses (`userData/courses/`) et réglages (jeton chiffré au repos via le trousseau système `safeStorage`).
- **Sur notre serveur minimal (`server/`) :**
  - Reçoit uniquement des **faits agrégés déjà calculés** (ex. verdict, watts cibles, pourcentage de réserve, temps restant), filtrés champ par champ par `validateCoachRequest`.
  - Ne stocke ni historique de course, ni profils FIT, ni données audio, ni noms de coureurs tiers.
  - Ne conserve que le compteur de questions par jeton d’accès, en mémoire, pour le quota horaire.

## 2. Capteurs, jeu et rivaux (lecture seule)

- **Capteurs Bluetooth :** profils standards ouverts (Cycling Power 0x1818, Fitness Machine 0x1826, Heart Rate 0x180D) en **lecture seule** (aucune commande de résistance envoyée).
- **Rivaux (Phase 4, facultatif) :**
  - Fonctionnalité désactivée par défaut.
  - Lecture en direct uniquement, **strictement en mémoire vive** pendant la course, effacée à l’arrêt.
  - Aucun nom personnel de rival n’est envoyé au serveur ou au modèle de langage (`riderLabel: "Coureur devant"`).
  - Avant d’utiliser la lecture des rivaux, vérifier la conformité avec les conditions d’utilisation en vigueur de la plateforme de cyclisme virtuel utilisée.

## 3. Avertissement sportif et santé

Coach Course fournit des estimations mathématiques (puissance critique, modèle W′ de Skiba) à titre indicatif pour l’aide à la gestion d’effort. L’application ne constitue ni un dispositif médical ni un suivi cardiologique. L’utilisateur reste seul responsable de son intensité d’effort et de sa sécurité physique.

## 4. Si tu diffuses une version de Borduro

- Ne mets jamais de clé d’API dans l’application : elle reste dans `server/.env`, sur le serveur.
- Si ton serveur est accessible à d’autres personnes, publie qui l’héberge et comment te contacter, et ne journalise que des faits agrégés.
- N’utilise pas de marque tierce dans le nom d’une version dérivée (voir [BRANDING.md](./BRANDING.md)).
