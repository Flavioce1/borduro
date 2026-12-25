/** French translations for the Strava strings (see ../index.ts). */
export const FR_STRAVA: Readonly<Record<string, string>> = {
  // Sign-in (main process and browser page)
  "Strava access was not granted. You can close this tab.": "Accès Strava refusé. Tu peux fermer cet onglet.",
  "Strava access was not granted.": "Accès Strava refusé.",
  "Borduro is connected to Strava. You can close this tab.": "Borduro est connecté à Strava. Tu peux fermer cet onglet.",
  "No answer from Strava within 5 minutes.": "Pas de réponse de Strava en 5 minutes.",
  "The sign-in page of Strava could not be opened in your browser.": "La page de connexion de Strava n’a pas pu s’ouvrir dans ton navigateur.",
  "Strava rejected the client ID or secret.": "Strava a refusé le Client ID ou le Client Secret.",
  "Strava returned error {status}.": "Strava a renvoyé l’erreur {status}.",
  "Unexpected answer from Strava.": "Réponse inattendue de Strava.",
  "Strava could not be reached: check your Internet connection.": "Strava est injoignable : vérifie ta connexion Internet.",
  "Enter the client ID and client secret of your Strava API application.": "Saisis le Client ID et le Client Secret de ton application API Strava.",
  "Borduro needs access to your activities: tick “View data about your activities” on Strava.":
    "Borduro a besoin d’accéder à tes activités : coche « Consulter les données de vos activités » sur Strava.",

  // Sync
  "Connect Strava first.": "Connecte d’abord Strava.",
  "Strava access expired or was revoked: connect again.": "L’accès Strava a expiré ou a été révoqué : reconnecte-toi.",
  "Strava is up to date.": "Strava est à jour.",
  "Strava update cancelled.": "Mise à jour Strava annulée.",
  "Strava limits how many rides can be read per 15 minutes: update again later to read the rest.":
    "Strava limite le nombre de sorties lues par quart d’heure : relance la mise à jour plus tard pour lire la suite.",

  // Panel
  "Reading Strava…": "Lecture de Strava…",
  "Update from Strava": "Mettre à jour depuis Strava",
  "Last update: {date}": "Dernière mise à jour : {date}",
  "Never updated": "Jamais mis à jour",
  "Strava update": "Mise à jour Strava",
  "Power of {done} of {total} rides read": "Puissance lue pour {done} sorties sur {total}",
  "Connected as {name}.": "Connecté en tant que {name}.",
  "Connected to Strava.": "Connecté à Strava.",
  "No rides read yet.": "Aucune sortie lue pour l’instant.",
  "{n} ride read": "{n} sortie lue",
  "{n} rides read": "{n} sorties lues",
  "{rides}, {n} with power.": "{rides}, dont {n} avec puissance.",
  "{n} ride still waiting for its power: update again in 15 minutes.": "{n} sortie attend encore sa puissance : relance la mise à jour dans 15 minutes.",
  "{n} rides still waiting for their power: update again in 15 minutes.": "{n} sorties attendent encore leur puissance : relance la mise à jour dans 15 minutes.",
  "Use my Strava weight ({kg} kg)": "Utiliser mon poids Strava ({kg} kg)",
  "Disconnect Strava": "Déconnecter Strava",
  "Reads your own rides with a power meter to complete your power profile. Only power curves and ride summaries are kept on this computer.":
    "Lit tes propres sorties avec capteur de puissance pour compléter ton profil. Seuls les records de puissance et le résumé des sorties sont gardés sur cet ordinateur.",
  "Create your Strava API application (2 minutes)": "Créer ton application API Strava (2 minutes)",
  "1. Open": "1. Ouvre",
  "and create an application (any name and website).": "et crée une application (nom et site au choix).",
  "2. Set “Authorization Callback Domain” to localhost.": "2. Mets « Authorization Callback Domain » sur localhost.",
  "3. Copy the Client ID and the Client Secret below, then connect.": "3. Copie le Client ID et le Client Secret ci-dessous, puis connecte-toi.",
  "Client ID": "Client ID",
  "Client Secret": "Client Secret",
  "Saved (leave empty to keep it)": "Enregistré (laisse vide pour le garder)",
  "Waiting for Strava in your browser…": "En attente de Strava dans ton navigateur…",
  "Connect Strava": "Connecter Strava",
  "The saved Strava connection cannot be read on this computer. Connect again.":
    "La connexion Strava enregistrée est illisible sur cet ordinateur. Reconnecte-toi.",

  // Profile
  "{rides}, {n} from Strava": "{rides}, dont {n} de Strava",

  // Disconnecting and partial updates
  "Disconnected on this computer, but Strava could not be told. Remove Borduro in your Strava settings, under My Apps.":
    "Déconnecté sur cet ordinateur, mais Strava n’a pas pu être prévenu. Retire Borduro dans tes réglages Strava, rubrique Mes applications.",
  "Could not disconnect Strava. Try again.": "Impossible de déconnecter Strava. Réessaie.",
  "The rides read from Strava will be erased from this computer.": "Les sorties lues depuis Strava seront effacées de cet ordinateur.",
  "Strava is up to date, except {n} ride whose power could not be read.": "Strava est à jour, sauf {n} sortie dont la puissance n’a pas pu être lue.",
  "Strava is up to date, except {n} rides whose power could not be read.": "Strava est à jour, sauf {n} sorties dont la puissance n’a pas pu être lue.",
};
