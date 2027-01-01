/** French translations for the main strings (see ../index.ts). */
export const FR_MAIN: Readonly<Record<string, string>> = {
  "Download refused ({status}).": "Téléchargement refusé ({status}).",
  // Global shortcuts (app/main/index.ts)
  "can I attack?": "je peux attaquer ?",
  "how am I doing?": "où j’en suis ?",

  // Sensors and dialogs (app/main/index.ts)
  "Unnamed sensor": "Capteur sans nom",
  "Import .fit rides (Garmin, Strava…)": "Importer des sorties .fit (Garmin, Strava…)",
  "FIT files": "Fichiers FIT",
  "Borduro's window keeps stopping. Quit Borduro and open it again: a race in progress is saved and can be resumed.":
    "La fenêtre de Borduro plante sans arrêt. Quitte Borduro puis rouvre-le : ta course en cours est enregistrée, tu pourras la reprendre.",
  "Export race journal": "Exporter le journal de course",

  // Coach server check (app/main/serverCheck.ts)
  "Server reachable, token accepted ({remaining}/{perHour} questions left this hour).":
    "Serveur joignable, jeton accepté (encore {remaining} questions sur {perHour} cette heure).",
  "Server reachable, token accepted.": "Serveur joignable, jeton accepté.",
  "Server reachable, but the access token was rejected.": "Serveur joignable, mais le jeton d’accès est refusé.",
  "The server returned error {status}.": "Le serveur a renvoyé l’erreur {status}.",
  "No server answered at this address. If you do not run a Borduro server yourself, choose “No AI” above: the coach does not need one. If you do, check the address and that it is started (npm run server).":
    "Aucun serveur n’a répondu à cette adresse. Si tu n’héberges pas ton propre serveur Borduro, choisis « Sans IA » plus haut : le coach n’en a pas besoin. Sinon, vérifie l’adresse et que le serveur est lancé (npm run server).",

  // Sauce for Zwift (app/main/rivalsClient.ts)
  Rider: "Coureur",
  "Sauce returned error {status}.": "Sauce a renvoyé l’erreur {status}.",
  "Sauce connected ({n} nearby rider · {km} km to go).": "Sauce connecté ({n} coureur proche · {km} km à faire).",
  "Sauce connected ({n} nearby riders · {km} km to go).": "Sauce connecté ({n} coureurs proches · {km} km à faire).",
  "Sauce connected ({n} nearby rider).": "Sauce connecté ({n} coureur proche).",
  "Sauce connected ({n} nearby riders).": "Sauce connecté ({n} coureurs proches).",
  "Sauce for Zwift is unreachable at this address.": "Sauce for Zwift est injoignable à cette adresse.",

  // Ride history (app/main/history.ts)
  "No rides found in {dir}.": "Aucune sortie trouvée dans {dir}.",
  "Borduro is not allowed to read {dir}.": "Borduro n’a pas l’autorisation de lire {dir}.",
  "No usable rides in {dir} ({n} unreadable file).": "Aucune sortie exploitable dans {dir} ({n} fichier illisible).",
  "No usable rides in {dir} ({n} unreadable files).": "Aucune sortie exploitable dans {dir} ({n} fichiers illisibles).",
  "No profile yet: it needs a ride with power, at least 20 minutes long, 5 of them harder.":
    "Pas encore de profil : il faut une sortie avec puissance d’au moins 20 minutes, dont 5 plus dures.",

  // Local speech recognition (app/main/whisper.ts, app/renderer/src/race/recorder.ts)
  "Voice questions ready. Speech stays on this computer.": "Questions à la voix prêtes. Ta voix reste sur cet ordinateur.",
  "Voice questions ready. A more accurate speech model is available ({size}).":
    "Questions à la voix prêtes. Un modèle vocal plus précis est disponible ({size}).",
  "Voice questions need a speech model ({size}, downloaded once).":
    "Les questions à la voix ont besoin d’un modèle vocal ({size}, téléchargé une seule fois).",
  "Downloading the speech model, {percent}%.": "Téléchargement du modèle vocal, {percent} %.",
  "Checking the speech model…": "Vérification du modèle vocal…",
  "Download it in Settings.": "Télécharge-le dans les réglages.",
  "The speech model could not be downloaded. {error}": "Le modèle vocal n’a pas pu être téléchargé. {error}",
  "The speech model could not be downloaded. {error} In the meantime, ask with the buttons or the keyboard.":
    "Le modèle vocal n’a pas pu être téléchargé. {error} En attendant, pose tes questions avec les boutons ou le clavier.",
  "The file arrived damaged.": "Le fichier est arrivé abîmé.",
  "{n} MB": "{n} Mo",
  "The speech engine is missing from this copy of Borduro. Reinstall Borduro to ask by voice.":
    "Le moteur vocal manque dans cette copie de Borduro. Réinstalle Borduro pour poser tes questions à la voix.",
  "Speech engine not built yet: run npm run whisper:build, or install whisper-cpp.":
    "Moteur vocal pas encore compilé : lance npm run whisper:build, ou installe whisper-cpp.",
  "The speech engine could not start ({error}). Reinstall Borduro; if it still fails, install whisper-cpp.":
    "Le moteur vocal n’a pas pu démarrer ({error}). Réinstalle Borduro ; si ça ne suffit pas, installe whisper-cpp.",
  "The speech engine could not start ({error}). Reinstall Borduro; if it still fails, check that your antivirus does not block whisper-cli.exe.":
    "Le moteur vocal n’a pas pu démarrer ({error}). Réinstalle Borduro ; si ça ne suffit pas, vérifie que ton antivirus ne bloque pas whisper-cli.exe.",
  "This computer's processor is too old for voice questions (it has no AVX2). Ask with the buttons or the keyboard.":
    "Le processeur de cet ordinateur est trop ancien pour les questions à la voix (il n’a pas l’AVX2). Pose tes questions avec les boutons ou le clavier.",
  "unexpected answer": "réponse inattendue",
  "Recording too short.": "Enregistrement trop court.",
  "No speech detected.": "Aucune parole détectée.",
  "Speech recognition took too long.": "La reconnaissance vocale a mis trop de temps.",
  "Speech recognition failed.": "La reconnaissance vocale a échoué.",
  "Microphone unavailable on this device.": "Micro indisponible sur cet appareil.",
  "Enter your API key first.": "Saisis d’abord ta clé API.",
  "Choose a model first.": "Choisis d’abord un modèle.",
  "The provider rejected the API key.": "Le fournisseur a refusé la clé API.",
  "Model or address not found. Check the model name and the API address.": "Modèle ou adresse introuvable. Vérifie le nom du modèle et l’adresse de l’API.",
  "The provider refused: rate limit or quota reached.": "Le fournisseur a refusé : limite de requêtes ou quota atteint.",
  "The answer took too long. Try again or choose another model.": "La réponse a mis trop de temps. Réessaie ou choisis un autre modèle.",
  "No answer after {seconds} s. Try again or choose another model.": "Pas de réponse après {seconds} s. Réessaie ou choisis un autre modèle.",
  "No local model server answered. Is Ollama or LM Studio running?": "Aucun serveur de modèle local n’a répondu. Ollama ou LM Studio est-il lancé ?",
  "Could not reach the provider. Check the API address and your connection.": "Impossible de joindre le fournisseur. Vérifie l’adresse de l’API et ta connexion.",
  "The model gave no usable answer. Try again, or choose another model.":
    "Le modèle n’a pas donné de réponse utilisable. Réessaie, ou choisis un autre modèle.",
  "The local model returned error {status}.": "Le modèle local a renvoyé l’erreur {status}.",
  "The provider returned error {status}.": "Le fournisseur a renvoyé l’erreur {status}.",
  "The local model returned an error: {error}": "Le modèle local a renvoyé une erreur : {error}",
  "The provider returned an error: {error}": "Le fournisseur a renvoyé une erreur : {error}",
  "The model answered in {seconds} s: “{text}”": "Le modèle a répondu en {seconds} s : « {text} »",

  // Comment on a finished race (app/main/debrief.ts)
  "The debrief needs a model of your own. Choose one in Settings, then try again.":
    "Le débrief a besoin d’un modèle à toi. Choisis-en un dans les réglages, puis réessaie.",
  "The local model server refused the request. Check its address and its access settings, then try again.":
    "Le serveur de modèle local a refusé la demande. Vérifie son adresse et ses réglages d’accès, puis réessaie.",
  "Start it, then try again.": "Lance-le, puis réessaie.",
  "The figures of this race could not be read, so nothing was sent. Try again with another race.":
    "Les chiffres de cette course sont illisibles, donc rien n’a été envoyé. Réessaie avec une autre course.",
  "The answer gave a figure that is not in your race, so it is not shown. Try again or choose another model.":
    "La réponse donnait un chiffre absent de ta course, donc elle n’est pas affichée. Réessaie ou choisis un autre modèle.",
  "Could not reach the provider. Check your connection, then try again.": "Impossible de joindre le fournisseur. Vérifie ta connexion, puis réessaie.",
  "Check your key in Settings.": "Vérifie ta clé dans les réglages.",
  "Try again later or choose another model.": "Réessaie plus tard ou choisis un autre modèle.",

  // Natural voice (app/main/neuralVoice.ts, app/main/voiceModel.ts)
  "Invalid request.": "Requête invalide.",
  "The natural voice took too long to start.": "La voix naturelle a mis trop de temps à démarrer.",
  "Its engine did not start.": "Son moteur n’a pas démarré.",
  "engine error": "erreur du moteur",
  "Unexpected answer from the natural voice.": "Réponse inattendue de la voix naturelle.",
  "The natural voice stopped unexpectedly (code {code}).": "La voix naturelle s’est arrêtée de façon inattendue (code {code}).",
  "Unknown voice.": "Voix inconnue.",
  "Nothing to say.": "Rien à dire.",
  "Text too long for one sentence.": "Texte trop long pour une phrase.",
  "The natural voice is not ready.": "La voix naturelle n’est pas prête.",
  "The natural voice stopped answering.": "La voix naturelle ne répond plus.",
  "Check your Internet connection.": "Vérifie ta connexion Internet.",
  "There is not enough space on the disk: the model takes {mb} MB.": "Il n’y a pas assez de place sur le disque : le modèle prend {mb} Mo.",
  "Borduro cannot write in its data folder.": "Borduro ne peut pas écrire dans son dossier de données.",
  "{file} is larger than expected.": "{file} est plus gros que prévu.",
  "{file} was cut short.": "{file} est incomplet.",
  "{file} stalled.": "Le téléchargement de {file} s’est bloqué.",
  "{file} is damaged (checksum mismatch).": "{file} est endommagé (somme de contrôle différente).",

  // The menu of macOS, with the words of its own apps (app/main/platform.ts)
  "About Borduro": "À propos de Borduro",
  "Services": "Services",
  "Hide Borduro": "Masquer Borduro",
  "Hide Others": "Masquer les autres",
  "Show All": "Tout afficher",
  "Quit Borduro": "Quitter Borduro",
  "File": "Fichier",
  "Close Window": "Fermer la fenêtre",
  "Undo": "Annuler",
  "Redo": "Rétablir",
  "Cut": "Couper",
  "Copy": "Copier",
  "Paste": "Coller",
  "Paste and Match Style": "Coller et adapter le style",
  "Select All": "Tout sélectionner",
  "Substitutions": "Substitutions",
  "Show Substitutions": "Afficher les substitutions",
  "Smart Quotes": "Guillemets intelligents",
  "Smart Dashes": "Tirets intelligents",
  "Text Replacement": "Remplacement de texte",
  "Speech": "Parole",
  "Start Speaking": "Commencer la lecture",
  "Stop Speaking": "Arrêter la lecture",
  "View": "Présentation",
  "Force Reload": "Forcer le rechargement",
  "Toggle Developer Tools": "Outils de développement",
  "Actual Size": "Taille réelle",
  "Zoom In": "Zoom avant",
  "Zoom Out": "Zoom arrière",
  "Toggle Full Screen": "Plein écran",
  "Window": "Fenêtre",
  "Minimize": "Placer dans le Dock",
  "Zoom": "Réduire/agrandir",
  "Bring All to Front": "Tout ramener au premier plan",

  // Start-up and checks
  "Enter the address first.": "Saisis d’abord l’adresse.",
  "Borduro could not read its settings: {error}": "Borduro n’a pas pu lire ses réglages : {error}",
  "unknown error": "erreur inconnue",
  "the disk is full": "le disque est plein",
  "the system refuses access to the file": "le système refuse l’accès au fichier",
  "another program is using the file": "un autre programme utilise le fichier",
  "error {code}": "erreur {code}",
};
