/** French translations for the main strings (see ../index.ts). */
export const FR_MAIN: Readonly<Record<string, string>> = {
  // Global shortcuts (app/main/index.ts)
  "can I attack?": "je peux attaquer ?",
  "how am I doing?": "comment je suis ?",

  // Sensors and dialogs (app/main/index.ts)
  "Unnamed sensor": "Capteur sans nom",
  "Import .fit rides (Garmin, Strava…)": "Importer des sorties .fit (Garmin, Strava…)",
  "FIT files": "Fichiers FIT",
  "Export race journal": "Exporter le journal de course",

  // Coach server check (app/main/serverCheck.ts)
  "Server reachable, token accepted ({remaining}/{perHour} questions left this hour).":
    "Serveur joignable, jeton reconnu ({remaining}/{perHour} questions restantes cette heure).",
  "Server reachable, token accepted.": "Serveur joignable, jeton reconnu.",
  "Server reachable, but the access token was rejected.": "Serveur joignable, mais jeton d'accès refusé.",
  "The server returned error {status}.": "Le serveur répond avec l'erreur {status}.",
  "Server unreachable. Is it running (npm run server)?": "Serveur injoignable. Est-il lancé (npm run server) ?",

  // Sauce for Zwift (app/main/rivalsClient.ts)
  Rider: "Coureur",
  "Sauce returned error {status}.": "Sauce répond avec l'erreur {status}.",
  "Sauce connected ({n} nearby rider · {km} km to go).": "Sauce connecté ({n} coureur proche · {km} km restants).",
  "Sauce connected ({n} nearby riders · {km} km to go).": "Sauce connecté ({n} coureurs proches · {km} km restants).",
  "Sauce connected ({n} nearby rider).": "Sauce connecté ({n} coureur proche).",
  "Sauce connected ({n} nearby riders).": "Sauce connecté ({n} coureurs proches).",
  "Sauce for Zwift is unreachable at this address.": "Sauce for Zwift injoignable sur cette adresse.",

  // Ride history (app/main/history.ts)
  "No rides found in {dir}.": "Aucune sortie trouvée dans {dir}.",
  "No usable rides in {dir} ({n} unreadable file).": "Aucune sortie exploitable dans {dir} ({n} fichier illisible).",
  "No usable rides in {dir} ({n} unreadable files).": "Aucune sortie exploitable dans {dir} ({n} fichiers illisibles).",

  // Local speech recognition (app/main/whisper.ts, app/renderer/src/race/recorder.ts)
  "Local Whisper ready (100% offline).": "Whisper local prêt (100 % hors ligne).",
  "Local Whisper not set up: install whisper-cpp (brew install whisper-cpp), then download a model.":
    "Whisper local non configuré : installe whisper-cpp (brew install whisper-cpp) puis télécharge un modèle.",
  "Model found, but the whisper-cli binary is missing (install whisper-cpp or set its path).":
    "Modèle présent, binaire whisper-cli introuvable (installe whisper-cpp ou indique son chemin).",
  "whisper-cli found. Download a speech model (tiny, ~75 MB) to enable local dictation.":
    "whisper-cli trouvé. Télécharge un modèle vocal (tiny, ~75 Mo) pour activer la dictée locale.",
  "Recording too short.": "Enregistrement trop court.",
  "No speech detected.": "Aucune parole détectée.",
  "Whisper failed: {message}": "Échec Whisper : {message}",
  "Download refused ({status}).": "Téléchargement refusé ({status}).",
  "Microphone unavailable on this device.": "Micro indisponible sur cet appareil.",
};
