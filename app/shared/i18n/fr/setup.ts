/** French translations for the first-launch setup (see ../index.ts). */
export const FR_SETUP: Readonly<Record<string, string>> = {
  "Run setup again": "Relancer la configuration",
  "Your profile": "Ton profil",
  "Strava": "Strava",
  "Voice": "Voix",
  "During the race": "Pendant la course",
  "Summary": "Récapitulatif",
  "A few steps to set up Borduro. Everything can be changed later in Settings.":
    "Quelques étapes pour configurer Borduro. Tout reste modifiable ensuite dans les réglages.",
  "done": "terminé",
  "Setup steps": "Étapes de configuration",
  "Step {n} of {total}": "Étape {n} sur {total}",
  "To build your profile, add Zwift rides, import .fit files, connect Strava, or type your best 5 and 20-minute powers in the step “Your profile”.":
    "Pour calculer ton profil, ajoute des sorties Zwift, importe des fichiers .fit, connecte Strava, ou saisis tes meilleures puissances sur 5 et 20 minutes à l’étape « Ton profil ».",
  "Back": "Retour",
  "Continue": "Continuer",
  "Edit": "Modifier",

  // Steps
  "The language of the screens, of the coach's answers and of voice questions.":
    "La langue des écrans, des réponses du coach et des questions à la voix.",
  "Borduro builds your power profile from the rides Zwift saves on this computer. The folder is found automatically when Zwift is installed in the usual place.":
    "Borduro calcule ton profil de puissance à partir des sorties que Zwift enregistre sur cet ordinateur. Le dossier est trouvé tout seul quand Zwift est installé à l’emplacement habituel.",
  "No Zwift, or no rides yet?": "Pas de Zwift, ou pas encore de sortie ?",
  "You can still start: import .fit files, exported from Garmin for example, connect Strava, or type your best 5 and 20-minute powers in the next step.":
    "Tu peux démarrer quand même : importe des fichiers .fit, exportés de Garmin par exemple, connecte Strava, ou saisis tes meilleures puissances sur 5 et 20 minutes à l’étape suivante.",
  "Borduro is not allowed to read this folder. On a Mac, allow it in System Settings → Privacy & Security → Files & Folders, then restart Borduro.":
    "Borduro n’a pas l’autorisation de lire ce dossier. Sur un Mac, autorise-le dans Réglages Système → Confidentialité et sécurité → Fichiers et dossiers, puis relance Borduro.",
  "Optional": "Facultatif",
  "Connect once; later, “Update from Strava” in Settings or Profile reads only the new rides.":
    "Connecte-toi une fois ; ensuite, « Mettre à jour depuis Strava » dans les réglages ou le profil ne lit que les nouvelles sorties.",
  "Optional: connect your power meter or smart trainer, and your heart rate strap. Borduro only reads them, with or without a game.":
    "Facultatif : connecte ton capteur de puissance ou ton home-trainer, et ta ceinture cardio. Borduro les lit seulement, avec ou sans jeu à côté.",
  "The coach server turns the computed figures into a short spoken sentence. Without it, the coach still answers with the figures.":
    "Le serveur du coach transforme les chiffres calculés en une phrase courte. Sans lui, le coach répond quand même avec les chiffres.",
  "The coach computes each answer on this computer: nothing to set up, nothing sent. An AI would say the same in more natural words and take freer questions, such as “should I eat now?”.":
    "Le coach calcule chaque réponse sur cet ordinateur : rien à régler, rien n’est envoyé. Une IA dirait la même chose avec des phrases plus naturelles et répondrait aux questions plus libres, comme « je mange maintenant ? ».",
  "You've still got 80 percent in the tank. Go now, but keep it to two minutes.": "Il te reste 80 pour cent de réserve. Tu peux y aller, mais pas plus de deux minutes.",
  "Automatic ({voice})": "Automatique ({voice})",
  "Automatic": "Automatique",
  "For a more natural voice, download an Enhanced or Premium voice: System Settings → Accessibility → Spoken Content → System voice → Manage Voices. Then pick it here.": "Pour une voix plus naturelle, télécharge une voix améliorée ou Premium : Réglages Système → Accessibilité → Contenu énoncé → Voix du système → Gérer les voix. Choisis-la ensuite ici.",
  "Windows has no voice for your language: one made for another language reads the answers. Download the natural voice, or add a voice in Windows Settings → Time & language → Speech, then restart Borduro.":
    "Windows n’a pas de voix française : une voix faite pour une autre langue lit les réponses. Télécharge la voix naturelle, ou ajoute une voix dans Paramètres Windows → Heure et langue → Voix, puis relance Borduro.",
  "Test the voice": "Tester la voix",
  "Ask questions out loud during the race. Speech is transcribed on this computer and the recording is deleted right away.":
    "Pose tes questions à voix haute pendant la course. La parole est transcrite sur cet ordinateur et l’enregistrement est supprimé aussitôt.",
  "Zwift only: name, flag, watts and heart rate from the Sauce for Zwift app (names are not saved). Without Zwift, leave this option as it is.":
    "Zwift uniquement : nom, drapeau, watts et cardio via l’app Sauce for Zwift (les noms ne sont pas enregistrés). Sans Zwift, laisse cette option telle quelle.",
  "Shortcuts during the race: {attack} Attack?, {status} Status?, {voice} voice question.":
    "Raccourcis pendant la course : {attack} Attaquer ?, {status} Mon état ?, {voice} question à la voix.",

  // Summary
  "No weight": "Pas de poids",
  "you typed {best5} W over 5 min, {best20} W over 20 min": "tu as saisi {best5} W sur 5 min, {best20} W sur 20 min",
  "Connected, {n} ride with power": "Connecté, {n} sortie avec puissance",
  "Connected, {n} rides with power": "Connecté, {n} sorties avec puissance",
  "Server reachable": "Serveur joignable",
  "Server not reachable": "Serveur injoignable",
  "Not tested": "Pas testé",
  "Spoken answers": "Réponses à voix haute",
  "Silent coach": "Coach silencieux",
  "voice questions ready": "questions à la voix prêtes",
  "no voice questions": "pas de questions à la voix",
  "speech model downloading ({percent}%)": "modèle vocal en téléchargement ({percent} %)",
  "Auto-start on": "Démarrage auto activé",
  "Auto-start off": "Démarrage auto désactivé",
  "Nearby riders on": "Suivi des coureurs proches activé",
  "Nearby riders off": "Suivi des coureurs proches désactivé",
  "No AI: computed answers": "Sans IA : réponses calculées",
  "Borduro server": "Serveur Borduro",
  "Claude, with your API key": "Claude, avec ta clé API",
  "Grok, with your API key": "Grok, avec ta clé API",
  "OpenAI-compatible API, with your key": "API compatible OpenAI, avec ta clé",
  "Local AI (Ollama, LM Studio)": "IA locale (Ollama, LM Studio)",
  "Your key stays on this computer, encrypted, and only goes to Anthropic. Create one in the Claude Console (console.anthropic.com).": "Ta clé reste sur cet ordinateur, chiffrée, et n’est envoyée qu’à Anthropic. Crées-en une dans la Claude Console (console.anthropic.com).",
  "Your key stays on this computer, encrypted, and only goes to xAI. Create one in the xAI Console (console.x.ai).": "Ta clé reste sur cet ordinateur, chiffrée, et n’est envoyée qu’à xAI. Crées-en une dans la xAI Console (console.x.ai).",
  "For OpenAI, Mistral, Groq, OpenRouter or any API that speaks the OpenAI format. Your key stays on this computer, encrypted, and only goes to that address.": "Pour OpenAI, Mistral, Groq, OpenRouter ou toute API au format OpenAI. Ta clé reste sur cet ordinateur, chiffrée, et n’est envoyée qu’à cette adresse.",
  "The model runs on this computer and nothing leaves it. Ollama listens on http://127.0.0.1:11434/v1, LM Studio on http://127.0.0.1:1234/v1. Pick a small model such as gemma4:e4b (6.6 GB) and test it: small models make more mistakes than the computed answers.": "Le modèle tourne sur cet ordinateur et rien n’en sort. Ollama écoute sur http://127.0.0.1:11434/v1, LM Studio sur http://127.0.0.1:1234/v1. Choisis un petit modèle comme gemma4:e4b (6,6 Go) et teste-le : les petits modèles font plus d’erreurs que les réponses calculées.",
  "Grok comments on your race after the ride. During a race, you hear the computed answers.": "Grok commente ta course après la sortie. En course, tu entends les réponses calculées.",
  "Recommendations: during a race, the computed answers, because no measured model had at least 95% of its first words within 6 s and at least 80% of good answers. For the debrief after the ride, Grok 4.7, with 97% of good answers from the script on in-race questions: its wait does not matter after the ride. You can still choose any model.":
    "Recommandations : en course, les réponses calculées, car aucun modèle mesuré n’a eu au moins 95 % de ses premiers mots en moins de 6 s et au moins 80 % de bonnes réponses. Pour le débrief après la sortie, Grok 4.7, avec 97 % de bonnes réponses du script sur des questions de course : son attente ne compte pas après la sortie. Tu peux quand même choisir n’importe quel modèle.",
  "Asking the model a sample question…": "Question test envoyée au modèle…",
  "The model is thinking… This can take up to {seconds} s.": "Le modèle réfléchit… Cela peut prendre jusqu’à {seconds} s.",
  "Could not run the test.": "Impossible de lancer le test.",
  "API key": "Clé API",
  "Key saved. Paste a new one to replace it.": "Clé enregistrée. Colles-en une nouvelle pour la remplacer.",
  "The saved key cannot be read on this computer. Paste it again.": "La clé enregistrée est illisible sur cet ordinateur. Colle-la à nouveau.",
  "The saved key was for the previous address and will not be sent to this one: paste the key to use here.": "La clé enregistrée était celle de l’adresse précédente et ne sera pas envoyée à celle-ci : colle la clé à utiliser ici.",
  "Model": "Modèle",
  "{count} models available: start typing to pick one.": "{count} modèles disponibles : commence à taper pour en choisir un.",
  "The test lists the models available.": "Le test liste les modèles disponibles.",
  "Who phrases the answers": "Qui formule les réponses",
  "API address": "Adresse de l’API",
  "Model name": "Nom du modèle",
  "Local server address": "Adresse du serveur local",
  "Save and ask a test question": "Enregistrer et poser une question test",
  "Fix the highlighted fields first.": "Corrige d’abord les champs signalés.",
  "Coach AI": "IA du coach",
  "Your model answers": "Ton modèle répond",
  "Your model did not answer": "Ton modèle n’a pas répondu",
  "A handlebar remote can ask too: choose its keys later in Settings.":
    "Une télécommande au guidon peut aussi poser les questions : choisis ses touches plus tard dans les réglages.",
  "Alerts on": "Alertes activées",
  "Alerts off": "Alertes désactivées",

  // Natural voice (components/VoicePicker.tsx, the setup summary)
  "Natural voice, male {number}": "Voix naturelle, homme {number}",
  "Natural voice, female {number}": "Voix naturelle, femme {number}",
  "{voice} (recommended)": "{voice} (recommandée)",
  "Supertonic 3": "Supertonic 3",
  "Pocket TTS": "Pocket TTS",
  "{voice} (download {mb} MB)": "{voice} (télécharger {mb} Mo)",
  "System voices": "Voix du système",
  "The natural voice is not available on this computer: a system voice speaks.":
    "La voix naturelle n’est pas disponible sur cet ordinateur : une voix du système parle.",
  "Downloading the natural voice: {percent}%. A system voice speaks until it is ready.":
    "Téléchargement de la voix naturelle : {percent} %. Une voix du système parle en attendant.",
  "Downloading the natural voice": "Téléchargement de la voix naturelle",
  "The natural voice is not downloaded yet: a system voice speaks.": "La voix naturelle n’est pas encore téléchargée : une voix du système parle.",
  "Download the natural voice ({mb} MB)": "Télécharger la voix naturelle ({mb} Mo)",
  "The download of the natural voice failed. {error} A system voice speaks.":
    "Le téléchargement de la voix naturelle a échoué. {error} Une voix du système parle.",
  "Two one-time downloads": "Deux téléchargements, une seule fois",
  "The coach's natural voice ({voice} MB) and the speech model for voice questions ({speech} MB). Both then work without the network. You can also do it later in Settings.":
    "La voix naturelle du coach ({voice} Mo) et le modèle vocal pour poser tes questions à la voix ({speech} Mo). Les deux marchent ensuite sans réseau. Tu peux aussi le faire plus tard dans les réglages.",
  "Download both ({mb} MB)": "Télécharger les deux ({mb} Mo)",
  "Retry the download": "Relancer le téléchargement",
  "The natural voice stopped working: {error} A system voice speaks.": "La voix naturelle ne fonctionne plus : {error} Une voix du système parle.",
  "Try the natural voice again": "Réessayer la voix naturelle",
  "The natural voice had trouble reading a sentence ({error}).":
    "La voix naturelle a eu du mal à lire une phrase ({error}).",
  "Natural voice ready. It speaks on this computer, without the network.": "Voix naturelle prête. Elle parle sur cet ordinateur, sans le réseau.",
  "Synthetic voice: Supertonic 3 by Supertone, under a license that forbids some uses (OpenRAIL-M).":
    "Voix de synthèse : Supertonic 3 de Supertone, sous une licence qui interdit certains usages (OpenRAIL-M).",
  "Synthetic voice: Pocket TTS by Kyutai, converted by Vincweb (CC BY 4.0).": "Voix de synthèse : Pocket TTS de Kyutai, converti par Vincweb (CC BY 4.0).",
  "Synthetic voice: Pocket TTS by Kyutai, converted by Vincweb, from a recording of Alba MacKenna (CC BY 4.0).":
    "Voix de synthèse : Pocket TTS de Kyutai, converti par Vincweb, d’après un enregistrement d’Alba MacKenna (CC BY 4.0).",
  "natural voice": "voix naturelle",
  "natural voice downloading ({percent}%)": "voix naturelle en téléchargement ({percent} %)",
  "system voice": "voix du système",

  // Addresses
  "Enter the address.": "Saisis l’adresse.",
  "This address is not complete. Example: https://api.mistral.ai/v1": "Cette adresse n’est pas complète. Exemple : https://api.mistral.ai/v1",
  "Start the address with https://, so that nothing travels in clear.": "Commence l’adresse par https://, pour que rien ne circule en clair.",
};
